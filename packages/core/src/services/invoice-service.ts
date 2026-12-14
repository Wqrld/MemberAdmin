import {
  PERMISSIONS,
  maskIban,
  type CreateInvoiceInput,
  type CreditInvoiceInput,
  type InvoiceDetail,
  type InvoiceListQuery,
  type InvoiceView,
  type MarkInvoicePaidInput,
  type Page,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission, assertSelfOrPermission, isSelf } from '../authz';
import { loadEnv, tenantUrl, type TenantUrlTarget } from '../config/env';
import { actorId, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { generateToken } from '../security/crypto';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { decryptIban } from '../finance/iban-store';
import {
  formatCreditNoteNumber,
  liveChargeStatus,
  openCents as invoiceOpenCents,
  overpaidCents,
} from '../finance/invoice-amounts';
import { plannedCollectionDate, utcDay } from '../finance/pre-notification';
import { loadBillingSettings, isDirectDebitReady } from './billing-settings-service';
import { queueEmail } from './mailer';
import { reactivateAfterSettlement } from './membership-reactivation';
import { modulesOf } from './module-service';
import { applyPaymentToInvoice, syncInvoiceFromCharge } from './payment-ledger';
import { releaseTabItemsOfInvoice } from './tab-items';

const DAY = 86_400_000;

const memberRefSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
} as const;

/**
 * Whether members may be sent to `/pay/:token`. The route belongs to `onlinePayments`; when that module is
 * off or not released (production mode hides it until Mollie is verified), a link would end on a not-found
 * page, so invoices point to a bank transfer instead.
 */
export async function onlinePaymentsAvailable(
  tenant: Pick<TenantContext, 'id' | 'modules'>,
): Promise<boolean> {
  return (await modulesOf(tenant)).onlinePayments;
}

export const payUrlFor = (tenant: string | TenantUrlTarget, token: string): string =>
  tenantUrl(loadEnv(), tenant, `/api/pay/${token}`);

const formatMoney = (cents: number, currency: string, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);

const formatDate = (date: Date, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);

// --- Numbering ----------------------------------------------------------------

/**
 * Next value of a per-association counter. A single atomic upsert: the row
 * lock it takes is held until the surrounding transaction ends, so concurrent
 * allocations queue up behind each other and a rolled-back transaction leaves
 * no gap (the increment rolls back with it).
 */
export async function nextCounter(uow: UnitOfWork, key: string): Promise<number> {
  const rows = await uow.tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO billing_counters (id, tenant_id, key, value)
    VALUES (gen_random_uuid(), ${uow.tenantId}::uuid, ${key}, 1)
    ON CONFLICT (tenant_id, key) DO UPDATE SET value = billing_counters.value + 1
    RETURNING value`;
  return rows[0]!.value;
}

export const formatInvoiceNumber = (year: number, sequence: number): string =>
  `${year}-${String(sequence).padStart(4, '0')}`;

// --- Creation -------------------------------------------------------------------

export interface CreateInvoiceInTx {
  memberId: string;
  lines: Array<{ description: string; quantity?: number; unitCents: number }>;
  description?: string | undefined;
  issueDate?: Date | undefined;
  dueAt?: Date | undefined;
  sendEmail: boolean;
  /** Dues run linkage / idempotency. */
  billingRunId?: string | undefined;
  tierId?: string | undefined;
  periodKey?: string | undefined;
  membershipId?: string | undefined;
  /** Source of the payable charge; default MEMBERSHIP for dues invoices, else MANUAL. */
  chargeSource?: 'TAB' | undefined;
}

/**
 * Creates an invoice, its lines and its charge in the caller's transaction.
 * The charge is what payments allocate against; the invoice mirrors it.
 */
export async function createInvoiceInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: CreateInvoiceInTx,
): Promise<{ id: string; number: string; totalCents: number; chargeId: string }> {
  const member = await uow.tx.member.findFirst({
    where: { id: input.memberId, deletedAt: null },
    select: {
      ...memberRefSelect,
      email: true,
      addressLine1: true,
      addressLine2: true,
      postalCode: true,
      city: true,
      country: true,
    },
  });
  if (!member) throw new NotFoundError('Member');

  const settings = await loadBillingSettings(ctx.tenant.id, uow.tx);
  const now = new Date();
  const issue = input.issueDate ?? now;
  const issueDate = new Date(
    Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth(), issue.getUTCDate()),
  );
  const dueAt = input.dueAt ?? new Date(issueDate.getTime() + settings.paymentTermDays * DAY);
  const year = issueDate.getUTCFullYear();

  const lines = input.lines.map((line, index) => {
    const quantity = line.quantity ?? 1;
    return {
      position: index + 1,
      description: line.description,
      quantity,
      unitCents: line.unitCents,
      amountCents: quantity * line.unitCents,
    };
  });
  const totalCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (totalCents <= 0) throw new ValidationError('An invoice needs a positive total');

  const sequence = await nextCounter(uow, `invoice:${year}`);
  const number = formatInvoiceNumber(year, sequence);
  const description = input.description ?? lines[0]!.description;
  const billTo = {
    name: displayName(member),
    email: member.email,
    addressLine1: member.addressLine1,
    addressLine2: member.addressLine2,
    postalCode: member.postalCode,
    city: member.city,
    country: member.country,
  };

  const invoice = await uow.tx.invoice.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: member.id,
      number,
      year,
      sequence,
      issueDate,
      dueAt,
      currency: ctx.tenant.currency,
      totalCents,
      description: description.slice(0, 300),
      billTo,
      billingRunId: input.billingRunId ?? null,
      tierId: input.tierId ?? null,
      periodKey: input.periodKey ?? null,
      dedupeKey: input.tierId && input.periodKey ? `${input.tierId}:${input.periodKey}` : null,
      payToken: generateToken(24),
      createdById: actorId(ctx.actor),
      lines: { create: lines },
    },
    select: { id: true, payToken: true },
  });

  const charge = await uow.tx.charge.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: member.id,
      invoiceId: invoice.id,
      membershipId: input.membershipId ?? null,
      source: input.chargeSource ?? (input.tierId ? 'MEMBERSHIP' : 'MANUAL'),
      description: `${number} ${description}`.slice(0, 300),
      amountCents: totalCents,
      currency: ctx.tenant.currency,
      dueAt,
    },
    select: { id: true },
  });

  uow.publish({
    type: 'invoice.created',
    payload: {
      invoiceId: invoice.id,
      number,
      memberId: member.id,
      amountCents: totalCents,
      currency: ctx.tenant.currency,
      dueAt: dueAt.toISOString(),
    },
  });
  uow.publish({
    type: 'charge.created',
    payload: {
      chargeId: charge.id,
      memberId: member.id,
      amountCents: totalCents,
      currency: ctx.tenant.currency,
    },
  });
  await recordAudit(uow, ctx, {
    action: 'invoice.created',
    entityType: 'Invoice',
    entityId: invoice.id,
    after: { number, memberId: member.id, totalCents, billingRunId: input.billingRunId ?? null },
  });

  if (input.sendEmail) {
    await queueInvoiceEmail(uow, ctx, invoice.id);
  }
  return { id: invoice.id, number, totalCents, chargeId: charge.id };
}

/** Queues the invoice mail (the worker attaches the PDF). */
export async function queueInvoiceEmail(
  uow: UnitOfWork,
  ctx: ServiceContext,
  invoiceId: string,
): Promise<void> {
  const invoice = await uow.tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      number: true,
      totalCents: true,
      paidCents: true,
      currency: true,
      dueAt: true,
      payToken: true,
      description: true,
      issueDate: true,
      plannedCollectionDate: true,
      preNotifiedAt: true,
      preNotifiedCents: true,
      creditedCents: true,
      member: { select: { id: true, email: true, firstName: true } },
    },
  });
  if (!invoice) throw new NotFoundError('Invoice');
  const mandate = await uow.tx.sepaMandate.findFirst({
    where: { memberId: invoice.member.id, status: 'ACTIVE' },
    select: { reference: true, ibanEncrypted: true },
  });
  const locale = ctx.tenant.locale;
  const openCents = invoiceOpenCents(invoice);
  const online = await onlinePaymentsAvailable(ctx.tenant);

  // Direct debit: announce the collection in this mail when its date is known (the mail is then
  // the SEPA pre-notification); otherwise the batch sends a separate notice later.
  let planned: Date | null = null;
  let settings: Awaited<ReturnType<typeof loadBillingSettings>> | null = null;
  if (mandate) {
    settings = await loadBillingSettings(ctx.tenant.id, uow.tx);
    const today = utcDay(new Date());
    if (
      invoice.preNotifiedAt &&
      invoice.plannedCollectionDate &&
      invoice.plannedCollectionDate >= today &&
      openCents <= (invoice.preNotifiedCents ?? 0)
    ) {
      planned = invoice.plannedCollectionDate; // resend: repeat what the debtor was already told
    } else if (isDirectDebitReady(settings)) {
      planned = plannedCollectionDate(
        invoice.issueDate,
        settings.collectionOffsetDays,
        settings.preNotificationDays,
      );
    }
  }
  await queueEmail(uow, ctx, {
    template: 'invoice.new',
    toEmail: invoice.member.email,
    memberId: invoice.member.id,
    vars: {
      invoiceId: invoice.id,
      firstName: invoice.member.firstName,
      number: invoice.number,
      description: invoice.description,
      amount: formatMoney(openCents, invoice.currency, locale),
      dueDate: formatDate(invoice.dueAt, locale),
      payUrl: online ? payUrlFor(ctx.tenant, invoice.payToken) : '',
      directDebit: !!mandate,
      collectionDate: planned ? formatDate(planned, locale) : '',
      mandateReference: mandate?.reference ?? '',
      creditorName: settings?.creditorName ?? '',
      creditorId: settings?.creditorId ?? '',
      iban: mandate ? maskIban(decryptIban(mandate.ibanEncrypted)) : '',
      preNotificationDays: settings?.preNotificationDays ?? 14,
      contactEmail:
        (
          await uow.tx.tenant.findUnique({
            where: { id: ctx.tenant.id },
            select: { contactEmail: true },
          })
        )?.contactEmail ?? '',
      locale,
    },
  });
  if (
    planned &&
    !(invoice.preNotifiedAt && invoice.plannedCollectionDate?.getTime() === planned.getTime())
  ) {
    await uow.tx.invoice.update({
      where: { id: invoice.id },
      data: {
        plannedCollectionDate: planned,
        preNotifiedAt: new Date(),
        preNotifiedCents: openCents,
      },
    });
  }
  await uow.tx.invoice.update({ where: { id: invoice.id }, data: { sentAt: new Date() } });
}

/** Treasurer raises an ad-hoc invoice. */
export async function createInvoice(ctx: ServiceContext, input: CreateInvoiceInput) {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const created = await withTenantTransaction(ctx.tenant.id, (uow) =>
    createInvoiceInTx(uow, ctx, {
      memberId: input.memberId,
      lines: input.lines,
      description: input.description,
      issueDate: input.issueDate,
      dueAt: input.dueAt,
      sendEmail: input.sendEmail,
    }),
  );
  return getInvoice(ctx, created.id);
}

// --- Views ----------------------------------------------------------------------

const lastCollectionInclude = {
  select: {
    status: true,
    returnReason: true,
    batch: { select: { requestedCollectionDate: true } },
  },
  orderBy: { createdAt: 'desc' },
  take: 1,
} satisfies Prisma.Invoice$collectionItemsArgs;

type InvoiceRow = Prisma.InvoiceGetPayload<{
  include: {
    member: { select: typeof memberRefSelect };
    charges: { select: { id: true; source: true } };
    collectionItems: typeof lastCollectionInclude;
  };
}>;

function toView(
  row: InvoiceRow,
  mandateMembers: Set<string>,
  canSeePayUrl: boolean,
  tenant: TenantUrlTarget,
  now = new Date(),
): InvoiceView {
  const open = row.status === 'OPEN' || row.status === 'PARTIALLY_PAID';
  const last = row.collectionItems[0];
  // A cancelled batch is not a bank failure.
  const failed =
    open &&
    !!last &&
    (last.status === 'REVERSED' ||
      (last.status === 'REJECTED' && last.returnReason !== 'batch_cancelled'));
  return {
    id: row.id,
    number: row.number,
    memberId: row.memberId,
    member: { id: row.member.id, displayName: displayName(row.member) },
    status: row.status,
    overdue: open && row.dueAt < now,
    issueDate: row.issueDate,
    dueAt: row.dueAt,
    currency: row.currency,
    totalCents: row.totalCents,
    paidCents: row.paidCents,
    creditedCents: row.creditedCents,
    openCents: open ? invoiceOpenCents(row) : 0,
    overpaidCents: row.status === 'VOID' ? 0 : overpaidCents(row),
    description: row.description,
    billingRunId: row.billingRunId,
    chargeId: row.charges[0]?.id ?? null,
    sentAt: row.sentAt,
    paidAt: row.paidAt,
    collectionMethod: mandateMembers.has(row.memberId) && !failed ? 'DIRECT_DEBIT' : 'PAYMENT_LINK',
    createdAt: row.createdAt,
    payUrl: canSeePayUrl ? payUrlFor(tenant, row.payToken) : null,
    lastCollectionDate: row.collectionItems[0]?.batch.requestedCollectionDate ?? null,
    collectionFailed: failed,
    source: row.charges[0]?.source ?? null,
  };
}

async function mandateMemberSet(tenantId: string, memberIds: string[]): Promise<Set<string>> {
  if (memberIds.length === 0) return new Set();
  const rows = await forTenant(tenantId).sepaMandate.findMany({
    where: { memberId: { in: memberIds }, status: 'ACTIVE' },
    select: { memberId: true },
  });
  return new Set(rows.map((row) => row.memberId));
}

export async function listInvoices(
  ctx: ServiceContext,
  query: InvoiceListQuery,
): Promise<Page<InvoiceView>> {
  if (!(query.memberId && isSelf(ctx.actor, query.memberId))) {
    assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  }
  const where: Prisma.InvoiceWhereInput = {};
  if (query.memberId) where.memberId = query.memberId;
  if (query.status) where.status = query.status;
  if (query.runId) where.billingRunId = query.runId;
  if (query.q) where.number = { startsWith: query.q };
  if (query.overdue) {
    where.status = { in: ['OPEN', 'PARTIALLY_PAID'] };
    where.dueAt = { lt: new Date() };
  }

  const rows = await forTenant(ctx.tenant.id).invoice.findMany({
    where,
    include: {
      member: { select: memberRefSelect },
      charges: { select: { id: true, source: true } },
      collectionItems: lastCollectionInclude,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const mandates = await mandateMemberSet(ctx.tenant.id, [...new Set(page.map((r) => r.memberId))]);
  const manager = await canManage(ctx);
  const online = await onlinePaymentsAvailable(ctx.tenant);
  return {
    items: page.map((row) =>
      toView(row, mandates, online && (manager || isSelf(ctx.actor, row.memberId)), ctx.tenant),
    ),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getInvoice(ctx: ServiceContext, invoiceId: string): Promise<InvoiceDetail> {
  const db = forTenant(ctx.tenant.id);
  const row = await db.invoice.findFirst({
    where: { id: invoiceId },
    include: {
      member: { select: memberRefSelect },
      charges: {
        select: {
          id: true,
          source: true,
          allocations: {
            select: {
              payment: {
                select: {
                  id: true,
                  status: true,
                  provider: true,
                  amountCents: true,
                  paidAt: true,
                  refundedCents: true,
                  refunds: {
                    select: { status: true, amountCents: true },
                    orderBy: { createdAt: 'asc' },
                  },
                },
              },
            },
          },
        },
      },
      lines: { orderBy: { position: 'asc' } },
      creditNotes: {
        select: { id: true, number: true, issueDate: true, amountCents: true, reason: true },
        orderBy: { createdAt: 'asc' },
      },
      collectionItems: {
        select: {
          id: true,
          batchId: true,
          status: true,
          returnReason: true,
          sequence: true,
          amountCents: true,
          batch: { select: { requestedCollectionDate: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!row) throw new NotFoundError('Invoice');
  assertSelfOrPermission(ctx, row.memberId, PERMISSIONS.PAYMENTS_READ);

  const mandates = await mandateMemberSet(ctx.tenant.id, [row.memberId]);
  const canSeePayUrl =
    (await onlinePaymentsAvailable(ctx.tenant)) &&
    (isSelf(ctx.actor, row.memberId) || (await canManage(ctx)));
  return {
    ...toView(row, mandates, canSeePayUrl, ctx.tenant),
    lines: row.lines.map((line) => ({
      id: line.id,
      position: line.position,
      description: line.description,
      quantity: line.quantity,
      unitCents: line.unitCents,
      amountCents: line.amountCents,
    })),
    voidReason: row.voidReason,
    creditNotes: row.creditNotes,
    payments: row.charges.flatMap((charge) =>
      charge.allocations.map(({ payment }) => ({
        paymentId: payment.id,
        status: payment.status,
        provider: payment.provider,
        amountCents: payment.amountCents,
        paidAt: payment.paidAt,
        refundedCents: payment.refundedCents,
        refunds: payment.refunds,
      })),
    ),
    collections: row.collectionItems.map((item) => ({
      itemId: item.id,
      batchId: item.batchId,
      status: item.status,
      sequence: item.sequence,
      amountCents: item.amountCents,
    })),
    payUrl: canSeePayUrl ? payUrlFor(ctx.tenant, row.payToken) : null,
  };
}

async function canManage(ctx: ServiceContext): Promise<boolean> {
  try {
    assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
    return true;
  } catch {
    return false;
  }
}

// --- Lifecycle ---------------------------------------------------------------------

async function loadMutable(uow: UnitOfWork, invoiceId: string) {
  const invoice = await uow.tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      number: true,
      memberId: true,
      status: true,
      totalCents: true,
      creditedCents: true,
      paidCents: true,
      currency: true,
      charges: { select: { id: true, paidCents: true, amountCents: true } },
    },
  });
  if (!invoice) throw new NotFoundError('Invoice');
  return invoice;
}

/** Void: the invoice should never have existed. Only possible while nothing was paid. */
export async function voidInvoice(
  ctx: ServiceContext,
  invoiceId: string,
  reason?: string | undefined,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invoice = await loadMutable(uow, invoiceId);
    if (invoice.status !== 'OPEN') {
      throw new ConflictError(
        'invoice.not_voidable',
        invoice.status === 'VOID'
          ? 'Invoice is already void'
          : 'Only an unpaid invoice can be voided; credit it instead',
      );
    }
    await assertNoCollectionInFlight(uow, invoice.id);
    await uow.tx.invoice.update({
      where: { id: invoice.id },
      data: { status: 'VOID', voidedAt: new Date(), voidReason: reason ?? null, dedupeKey: null },
    });
    await uow.tx.charge.updateMany({
      where: { invoiceId: invoice.id },
      data: { status: 'VOID', voidedAt: new Date() },
    });
    await releaseTabItemsOfInvoice(uow, invoice.id, 'VOID');
    uow.publish({
      type: 'invoice.voided',
      payload: { invoiceId: invoice.id, number: invoice.number, memberId: invoice.memberId },
    });
    await recordAudit(uow, ctx, {
      action: 'invoice.voided',
      entityType: 'Invoice',
      entityId: invoice.id,
      before: { status: invoice.status },
      after: { status: 'VOID', reason: reason ?? null },
    });
    // Writing the debt off may be what brings a deactivated member back.
    await reactivateAfterSettlement(uow, invoice.memberId);
  });
}

/**
 * Credit note: cancels all (default) or part of what an invoice asks, with its own number
 * ("C2026-0003"); the invoice itself never changes. Money already received stays where it is:
 * whatever was paid beyond the reduced amount shows as `overpaidCents`, for the treasurer to
 * refund (the refund then takes it off the invoice). A full credit frees the billing period and
 * releases tab items, as before.
 */
export async function creditInvoice(
  ctx: ServiceContext,
  invoiceId: string,
  input: CreditInvoiceInput = {},
): Promise<{ creditNoteId: string; number: string; amountCents: number }> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const reason = input.reason ?? null;
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invoice = await loadMutable(uow, invoiceId);
    if (invoice.status === 'VOID' || invoice.status === 'CREDITED') {
      throw new ConflictError('invoice.not_creditable', `Invoice is already ${invoice.status}`);
    }
    const creditable = invoice.totalCents - invoice.creditedCents;
    const amountCents = input.amountCents ?? creditable;
    if (amountCents <= 0 || amountCents > creditable) {
      throw new ValidationError('Credit amount exceeds what is left on this invoice', [
        { path: 'amountCents', message: `At most ${creditable} cents can be credited` },
      ]);
    }
    await assertNoCollectionInFlight(uow, invoice.id);

    const now = new Date();
    const issueDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const year = issueDate.getUTCFullYear();
    const sequence = await nextCounter(uow, `credit:${year}`);
    const number = formatCreditNoteNumber(year, sequence);
    const note = await uow.tx.creditNote.create({
      data: {
        tenantId: ctx.tenant.id,
        invoiceId: invoice.id,
        number,
        year,
        sequence,
        issueDate,
        amountCents,
        currency: invoice.currency,
        reason,
        createdById: actorId(ctx.actor),
      },
      select: { id: true },
    });

    const creditedCents = invoice.creditedCents + amountCents;
    const full = creditedCents >= invoice.totalCents;
    await uow.tx.invoice.update({
      where: { id: invoice.id },
      data: {
        creditedCents,
        ...(full ? { status: 'CREDITED', voidedAt: now, voidReason: reason, dedupeKey: null } : {}),
      },
    });
    // The charge owes what is left; the money received stays allocated (overpaid until refunded).
    for (const charge of invoice.charges) {
      const owed = Math.max(0, charge.amountCents - amountCents);
      await uow.tx.charge.update({
        where: { id: charge.id },
        data: full
          ? { amountCents: 0, status: 'VOID', voidedAt: now }
          : {
              amountCents: owed,
              status: liveChargeStatus({ amountCents: owed, paidCents: charge.paidCents }),
            },
      });
      await syncInvoiceFromCharge(uow, charge.id);
    }
    if (full) await releaseTabItemsOfInvoice(uow, invoice.id, 'CREDITED');
    uow.publish({
      type: 'invoice.credited',
      payload: {
        invoiceId: invoice.id,
        number: invoice.number,
        memberId: invoice.memberId,
        paidCents: invoice.paidCents,
        creditNoteNumber: number,
        amountCents,
        full,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'invoice.credited',
      entityType: 'Invoice',
      entityId: invoice.id,
      before: { status: invoice.status, creditedCents: invoice.creditedCents },
      after: {
        creditNote: number,
        amountCents,
        creditedCents,
        full,
        reason,
        paidCents: invoice.paidCents,
      },
    });
    await reactivateAfterSettlement(uow, invoice.memberId);
    return { creditNoteId: note.id, number, amountCents };
  });
}

async function assertNoCollectionInFlight(uow: UnitOfWork, invoiceId: string): Promise<void> {
  const inFlight = await uow.tx.collectionItem.findFirst({
    where: {
      invoiceId,
      status: 'PENDING',
      batch: { status: { in: ['CREATED', 'SUBMITTED'] } },
    },
    select: { id: true },
  });
  if (inFlight) {
    throw new ConflictError(
      'invoice.in_collection',
      'This invoice is part of a direct-debit batch; cancel the batch first',
    );
  }
}

/** Manual payment for one invoice (bank transfer seen, cash received). */
export async function markInvoicePaid(
  ctx: ServiceContext,
  invoiceId: string,
  input: MarkInvoicePaidInput,
): Promise<InvoiceDetail> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invoice = await loadMutable(uow, invoiceId);
    const amountCents = input.amountCents ?? invoiceOpenCents(invoice);
    if (amountCents <= 0) throw new ConflictError('invoice.nothing_due', 'Nothing left to pay');
    await applyPaymentToInvoice(uow, ctx, invoiceId, {
      amountCents,
      provider:
        input.method === 'CASH' ? 'CASH' : input.method === 'MANUAL' ? 'MANUAL' : 'BANK_TRANSFER',
      paidAt: input.paidAt ?? new Date(),
      description: input.note ?? `Invoice ${invoice.number}`,
    });
  });
  return getInvoice(ctx, invoiceId);
}

export async function resendInvoice(ctx: ServiceContext, invoiceId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invoice = await loadMutable(uow, invoiceId);
    if (invoice.status !== 'OPEN' && invoice.status !== 'PARTIALLY_PAID') {
      throw new ConflictError('invoice.not_open', 'Only open invoices can be sent again');
    }
    await queueInvoiceEmail(uow, ctx, invoiceId);
    await recordAudit(uow, ctx, {
      action: 'invoice.resent',
      entityType: 'Invoice',
      entityId: invoiceId,
    });
  });
}

/** Authorised lookup used by the PDF endpoint. */
export async function assertCanReadInvoice(ctx: ServiceContext, invoiceId: string): Promise<void> {
  const invoice = await forTenant(ctx.tenant.id).invoice.findFirst({
    where: { id: invoiceId },
    select: { memberId: true },
  });
  if (!invoice) throw new NotFoundError('Invoice');
  assertSelfOrPermission(ctx, invoice.memberId, PERMISSIONS.PAYMENTS_READ);
}

/** PDF of one invoice for its member or the board. */
export async function getInvoicePdf(
  ctx: ServiceContext,
  invoiceId: string,
): Promise<{ filename: string; body: Buffer }> {
  await assertCanReadInvoice(ctx, invoiceId);
  const { renderInvoicePdfById } = await import('./invoice-pdf');
  return renderInvoicePdfById(ctx.tenant.id, invoiceId);
}
