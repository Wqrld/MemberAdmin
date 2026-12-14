import { forTenant } from '@memberadmin/database';
import { logger } from '../observability/logger';
import type {
  CreatePaymentRequest,
  EmailPort,
  OutboundEmail,
  PaymentPort,
  ProviderPayment,
  ProviderRefund,
} from '../ports';
import { isDemoTenant } from './guard';

/**
 * Port decorators for demo tenants. `ports.email(tenantId)` and
 * `ports.payments(tenantId)` return these, so the decision is made at the
 * adapter boundary: for a demo tenant the real adapter is never reached.
 */

// --- email: sink instead of SMTP ---------------------------------------------

export function guardedEmail(real: EmailPort, tenantId: string): EmailPort {
  return {
    async send(message: OutboundEmail) {
      if (await isDemoTenant(tenantId)) return sinkEmail(tenantId, message);
      return real.send(message);
    },
  };
}

async function sinkEmail(
  tenantId: string,
  message: OutboundEmail,
): Promise<{ providerMessageId?: string }> {
  const row = await forTenant(tenantId).demoMailboxMessage.create({
    data: {
      tenantId,
      toEmail: message.to.slice(0, 320),
      fromName: message.fromName?.slice(0, 200) ?? null,
      subject: message.subject.slice(0, 500),
      html: message.html,
      text: message.text ?? null,
      attachments: (message.attachments ?? []).map((a) => a.filename),
    },
    select: { id: true },
  });
  return { providerMessageId: `demo-${row.id}` };
}

// --- payments: simulated provider ----------------------------------------------

const SIM_PREFIX = 'sim_';

/** `sim_<cents>_<random>` carries the amount, so getPayment needs no storage. */
function simAmount(id: string): number {
  return Number(id.split('_')[1] ?? 0) || 0;
}

const simRefunds = new Map<string, ProviderRefund[]>();

function randomId(): string {
  return Math.random().toString(36).slice(2, 12);
}

function settleLater(providerPaymentId: string): void {
  // The payment row only learns its provider id after createPayment returns,
  // so the "webhook" fires a moment later, and once more as a safety net.
  for (const delay of [900, 4000]) {
    const timer = setTimeout(() => {
      import('../services/billing-service')
        .then((m) => m.handlePaymentNotification(providerPaymentId))
        .catch((error: unknown) => logger.warn({ err: error }, 'simulated payment settle failed'));
    }, delay);
    timer.unref?.();
  }
}

export class SimulatedPaymentPort implements PaymentPort {
  async createPayment(request: CreatePaymentRequest): Promise<ProviderPayment> {
    const id = `${SIM_PREFIX}${request.amountCents}_${randomId()}`;
    settleLater(id);
    return {
      providerPaymentId: id,
      status: 'PENDING',
      // Straight back to the return page, which polls until the simulated webhook lands.
      checkoutUrl: request.redirectUrl,
      method: 'ideal',
      amountCents: request.amountCents,
      currency: request.currency,
      paidAt: null,
      failureReason: null,
      mandateId: null,
      customerId: null,
    };
  }

  async getPayment(providerPaymentId: string): Promise<ProviderPayment> {
    return {
      providerPaymentId,
      status: 'PAID',
      checkoutUrl: null,
      method: 'ideal',
      amountCents: simAmount(providerPaymentId),
      currency: 'EUR',
      paidAt: new Date(),
      failureReason: null,
      mandateId: null,
      customerId: null,
    };
  }

  async createCustomer(): Promise<{ customerId: string }> {
    return { customerId: `sim_cus_${randomId()}` };
  }

  async createRefund(input: {
    providerPaymentId: string;
    amountCents: number;
    currency: string;
  }): Promise<{ providerRefundId: string }> {
    const providerRefundId = `sim_re_${randomId()}`;
    const list = simRefunds.get(input.providerPaymentId) ?? [];
    list.push({
      providerRefundId,
      status: 'REFUNDED',
      amountCents: input.amountCents,
      currency: input.currency,
    });
    simRefunds.set(input.providerPaymentId, list);
    settleLater(input.providerPaymentId);
    return { providerRefundId };
  }

  async listRefunds(providerPaymentId: string): Promise<ProviderRefund[]> {
    return simRefunds.get(providerPaymentId) ?? [];
  }
}

const simulated = new SimulatedPaymentPort();

export function guardedPayments(real: PaymentPort, tenantId: string): PaymentPort {
  const pick = async (): Promise<PaymentPort> =>
    (await isDemoTenant(tenantId)) ? simulated : real;
  return {
    createPayment: async (r) => (await pick()).createPayment(r),
    getPayment: async (id) => {
      // A simulated id is never sent to Mollie, whatever tenant claims it.
      if (id.startsWith(SIM_PREFIX)) return simulated.getPayment(id);
      return (await pick()).getPayment(id);
    },
    createCustomer: async (i) => (await pick()).createCustomer(i),
    createRefund: async (i) => (await pick()).createRefund(i),
    listRefunds: async (id) => {
      if (id.startsWith(SIM_PREFIX)) return simulated.listRefunds(id);
      return (await pick()).listRefunds(id);
    },
  };
}
