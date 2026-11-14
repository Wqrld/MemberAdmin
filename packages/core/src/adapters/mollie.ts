import { loadEnv } from '../config/env';
import { UpstreamError } from '../errors';
import type { CreatePaymentRequest, PaymentPort, ProviderPayment, ProviderRefund } from '../ports';

/**
 * Mollie adapter, written against the REST API with `fetch` rather than the
 * SDK: the surface we need is four calls, and this keeps the dependency (and
 * its ESM/CJS quirks) out of the container.
 *
 * Mollie amounts are decimal strings in major units; the rest of the system
 * uses integer cents. The conversion lives here and nowhere else.
 */
export class MollieAdapter implements PaymentPort {
  constructor(
    private readonly apiKey = loadEnv().MOLLIE_API_KEY,
    private readonly baseUrl = loadEnv().MOLLIE_API_BASE,
  ) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new UpstreamError('mollie', 'Request failed', error);
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new UpstreamError('mollie', `${response.status} ${body.slice(0, 300)}`);
    }
    return (await response.json()) as T;
  }

  async createPayment(request: CreatePaymentRequest): Promise<ProviderPayment> {
    const payload: Record<string, unknown> = {
      amount: { currency: request.currency, value: toDecimal(request.amountCents) },
      description: request.description.slice(0, 255),
      redirectUrl: request.redirectUrl,
      webhookUrl: request.webhookUrl,
      metadata: { reference: request.reference },
    };
    if (request.customerId) payload.customerId = request.customerId;
    if (request.sequenceType) payload.sequenceType = request.sequenceType;
    if (request.mandateId) payload.mandateId = request.mandateId;

    const payment = await this.request<MolliePayment>('/payments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return mapPayment(payment);
  }

  async getPayment(providerPaymentId: string): Promise<ProviderPayment> {
    return mapPayment(
      await this.request<MolliePayment>(`/payments/${encodeURIComponent(providerPaymentId)}`),
    );
  }

  async createCustomer(input: { name: string; email: string }): Promise<{ customerId: string }> {
    const customer = await this.request<{ id: string }>('/customers', {
      method: 'POST',
      body: JSON.stringify({ name: input.name, email: input.email }),
    });
    return { customerId: customer.id };
  }

  async createRefund(input: {
    providerPaymentId: string;
    amountCents: number;
    currency: string;
    description?: string;
  }): Promise<{ providerRefundId: string }> {
    const refund = await this.request<{ id: string }>(
      `/payments/${encodeURIComponent(input.providerPaymentId)}/refunds`,
      {
        method: 'POST',
        body: JSON.stringify({
          amount: { currency: input.currency, value: toDecimal(input.amountCents) },
          description: input.description?.slice(0, 255),
        }),
      },
    );
    return { providerRefundId: refund.id };
  }

  async listRefunds(providerPaymentId: string): Promise<ProviderRefund[]> {
    const result = await this.request<{ _embedded?: { refunds?: MollieRefund[] } }>(
      `/payments/${encodeURIComponent(providerPaymentId)}/refunds?limit=250`,
    );
    return (result._embedded?.refunds ?? []).map((refund) => ({
      providerRefundId: refund.id,
      status: REFUND_STATUS_MAP[refund.status] ?? 'PENDING',
      amountCents: toCents(refund.amount.value),
      currency: refund.amount.currency,
    }));
  }
}

interface MollieRefund {
  id: string;
  status: string;
  amount: { value: string; currency: string };
}

const REFUND_STATUS_MAP: Record<string, ProviderRefund['status']> = {
  queued: 'QUEUED',
  pending: 'PENDING',
  processing: 'PROCESSING',
  refunded: 'REFUNDED',
  failed: 'FAILED',
  canceled: 'CANCELED',
};

interface MolliePayment {
  id: string;
  status: string;
  method: string | null;
  amount: { value: string; currency: string };
  paidAt?: string;
  mandateId?: string | null;
  customerId?: string | null;
  details?: { failureReason?: string };
  _links?: { checkout?: { href: string } };
}

const STATUS_MAP: Record<string, ProviderPayment['status']> = {
  open: 'PENDING',
  pending: 'PENDING',
  authorized: 'AUTHORIZED',
  paid: 'PAID',
  failed: 'FAILED',
  expired: 'EXPIRED',
  canceled: 'CANCELLED',
};

function mapPayment(payment: MolliePayment): ProviderPayment {
  return {
    providerPaymentId: payment.id,
    status: STATUS_MAP[payment.status] ?? 'PENDING',
    checkoutUrl: payment._links?.checkout?.href ?? null,
    method: payment.method,
    amountCents: toCents(payment.amount.value),
    currency: payment.amount.currency,
    paidAt: payment.paidAt ? new Date(payment.paidAt) : null,
    failureReason: payment.details?.failureReason ?? null,
    mandateId: payment.mandateId ?? null,
    customerId: payment.customerId ?? null,
  };
}

function toDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}

function toCents(value: string): number {
  return Math.round(Number.parseFloat(value) * 100);
}
