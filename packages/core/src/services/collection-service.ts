import {
  PERMISSIONS,
  maskIban,
  type CollectionBatchView,
  type CollectionCandidate,
  type CollectionItemView,
  type CollectionPreview,
  type CollectionSkip,
  type CreateCollectionInput,
  type Page,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  systemClient,
  withTenantTransaction,
  type TransactionClient,
  type UnitOfWork,
} from '@memberadmin/database';
import { assertPermission } from '../authz';
import {
  coveredByInvoiceNotice,
  earliestNotifiedCollection,
  utcDay,
} from '../finance/pre-notification';
import { actorId, type ServiceContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { decryptIban } from '../finance/iban-store';
import { buildPain008, type Pain008Group } from '../finance/pain008';
import { sepaId } from '../finance/sepa-text';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { formatMoney } from './billing-service';
import { queueEmail } from './mailer';
import {
  isDirectDebitReady,
  loadBillingSettings,
  type LoadedBillingSettings,
} from './billing-settings-service';
import { nextCounter } from './invoice-service';
import { reversePaymentInTx } from './payment-ledger';
import { openCents as invoiceOpenCents } from '../finance/invoice-amounts';

const DAY = 86_400_000;
const utcDate = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const memberRefSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
} as const;

interface Candidate extends CollectionCandidate {
  mandateId: string;
  remittance: string;
  /** Set when the invoice mail already pre-notified this collection. */
  noticeSentAt: Date | null;
}

async function selectCandidates(
  tenantId: string,
  input: CreateCollectionInput,
  currency: string,
  tx?: TransactionClient,
): Promise<{ candidates: Candidate[]; skipped: CollectionSkip[] }> {
  // Inside a transaction use its connection (see loadBillingSettings).
  const db = (tx ?? forTenant(tenantId)) as TransactionClient;
  const dueBy = new Date(utcDate(input.dueBy ?? input.requestedCollectionDate).getTime() + DAY - 1);

  const invoices = await db.invoice.findMany({
    where: {
      currency,
      status: { in: ['OPEN', 'PARTIALLY_PAID'] },
      ...(input.invoiceIds ? { id: { in: input.invoiceIds } } : {}),
    },
    select: {
      id: true,
      number: true,
      memberId: true,
      totalCents: true,
      creditedCents: true,
      paidCents: true,
      dueAt: true,
      description: true,
      plannedCollectionDate: true,
      preNotifiedAt: true,
      preNotifiedCents: true,
      member: { select: memberRefSelect },
    },
    orderBy: [{ dueAt: 'asc' }, { number: 'asc' }],
  });

  const memberIds = [...new Set(invoices.map((invoice) => invoice.memberId))];
  const mandates = await db.sepaMandate.findMany({
    where: { memberId: { in: memberIds }, status: 'ACTIVE' },
    select: { id: true, memberId: true, reference: true, sequence: true },
  });
  const mandateByMember = new Map(mandates.map((mandate) => [mandate.memberId, mandate]));

  const inFlight = await db.collectionItem.findMany({
    where: {
      status: 'PENDING',
      batch: { status: { in: ['CREATED', 'SUBMITTED'] } },
      OR: [
        { invoiceId: { in: invoices.map((i) => i.id) } },
        { mandateId: { in: mandates.map((m) => m.id) } },
      ],
    },
    select: { invoiceId: true, mandateId: true, sequence: true },
  });
  const invoicesInFlight = new Set(inFlight.map((item) => item.invoiceId));
  const frstInFlight = new Set(
    inFlight.filter((item) => item.sequence === 'FRST').map((item) => item.mandateId),
  );

  const candidates: Candidate[] = [];
  const skipped: CollectionSkip[] = [];
  const frstTaken = new Set<string>();

  for (const invoice of invoices) {
    const base = {
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      memberId: invoice.memberId,
      displayName: displayName(invoice.member),
    };
    const mandate = mandateByMember.get(invoice.memberId);
    if (invoice.dueAt > dueBy) {
      skipped.push({ ...base, reason: 'not_due_yet', dueAt: invoice.dueAt.toISOString() });
    } else if (!mandate) {
      skipped.push({ ...base, reason: 'no_active_mandate' });
    } else if (invoicesInFlight.has(invoice.id)) {
      skipped.push({ ...base, reason: 'already_in_batch' });
    } else if (
      mandate.sequence === 'FRST' &&
      (frstInFlight.has(mandate.id) || frstTaken.has(mandate.id))
    ) {
      // A first collection must be accepted by the bank before the next one is RCUR.
      skipped.push({ ...base, reason: 'first_collection_pending' });
    } else {
      if (mandate.sequence === 'FRST') frstTaken.add(mandate.id);
      const amountCents = invoiceOpenCents(invoice);
      const covered = coveredByInvoiceNotice(invoice, input.requestedCollectionDate, amountCents);
      candidates.push({
        ...base,
        preNotified: covered,
        noticeSentAt: covered ? invoice.preNotifiedAt : null,
        amountCents,
        sequence: mandate.sequence,
        mandateReference: mandate.reference,
        mandateId: mandate.id,
        remittance: `${invoice.number} ${invoice.description ?? ''}`.trim(),
      });
    }
  }
  return { candidates, skipped };
}

function assertCollectionDate(date: Date, leadDays: number): void {
  const day = utcDate(date);
  const weekday = day.getUTCDay();
  if (weekday === 0 || weekday === 6) {
    throw new ValidationError('The collection date must be a business day', [
      { path: 'requestedCollectionDate', message: 'collection.not_a_business_day' },
    ]);
  }
  const earliest = utcDate(new Date(Date.now() + leadDays * DAY));
  if (day < earliest) {
    throw new ValidationError(`The collection date is too soon (at least ${leadDays} days ahead)`, [
      { path: 'requestedCollectionDate', message: 'collection.too_soon' },
    ]);
  }
}

/** Debtors without a pre-notification in the invoice mail need the full period before the date. */
function assertPreNotificationPeriod(candidates: Candidate[], date: Date, days: number): void {
  const earliest = earliestNotifiedCollection(new Date(), days);
  const late = candidates.filter((c) => !c.preNotified);
  if (late.length > 0 && utcDay(date) < earliest) {
    throw new ValidationError(
      `The collection date is too soon: debtors must be told at least ${days} days ahead (earliest ${earliest.toISOString().slice(0, 10)}) ` +
        `unless their invoice mail already announced it (${late.length} invoice(s) need a notice)`,
      [{ path: 'requestedCollectionDate', message: 'collection.pre_notification_too_soon' }],
    );
  }
}

export async function previewCollection(
  ctx: ServiceContext,
  input: CreateCollectionInput,
): Promise<CollectionPreview> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const settings = await loadBillingSettings(ctx.tenant.id);
  const { candidates, skipped } = await selectCandidates(ctx.tenant.id, input, ctx.tenant.currency);

  const blockers: string[] = [];
  if (!isDirectDebitReady(settings)) blockers.push('creditor_not_configured');
  try {
    assertCollectionDate(input.requestedCollectionDate, settings.collectionLeadDays);
  } catch (error) {
    blockers.push(
      error instanceof ValidationError
        ? (error.details?.[0]?.message ?? 'invalid_date')
        : 'invalid_date',
    );
  }
  try {
    assertPreNotificationPeriod(
      candidates,
      input.requestedCollectionDate,
      settings.preNotificationDays,
    );
  } catch {
    blockers.push('pre_notification_too_soon');
  }
  if (candidates.length === 0) blockers.push('nothing_to_collect');

  return {
    earliestDate: earliestNotifiedCollection(new Date(), settings.preNotificationDays)
      .toISOString()
      .slice(0, 10),
    preNotificationDays: settings.preNotificationDays,
    toNotifyCount: candidates.filter((c) => !c.preNotified).length,
    requestedCollectionDate: utcDate(input.requestedCollectionDate).toISOString().slice(0, 10),
    currency: ctx.tenant.currency,
    itemCount: candidates.length,
    totalCents: candidates.reduce((sum, c) => sum + c.amountCents, 0),
    frstCount: candidates.filter((c) => c.sequence === 'FRST').length,
    rcurCount: candidates.filter((c) => c.sequence === 'RCUR').length,
    items: candidates.map(({ mandateId: _m, remittance: _r, noticeSentAt: _n, ...rest }) => rest),
    skipped,
    blockers,
  };
}

export async function createCollection(
  ctx: ServiceContext,
  input: CreateCollectionInput,
): Promise<CollectionBatchView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const settings = await loadBillingSettings(ctx.tenant.id);
  if (!isDirectDebitReady(settings)) {
    throw new ConflictError(
      'collection.creditor_not_configured',
      'Set the creditor ID, creditor name and IBAN in the billing settings first',
    );
  }
  assertCollectionDate(input.requestedCollectionDate, settings.collectionLeadDays);
  const contactEmail =
    (
      await systemClient().tenant.findUnique({
        where: { id: ctx.tenant.id },
        select: { contactEmail: true },
      })
    )?.contactEmail ?? '';

  const batchId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    // Serialise batch creation per association so two treasurers cannot pick the same invoices.
    await uow.tx
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'collection:' + ctx.tenant.id}))`;
    const { candidates } = await selectCandidates(
      ctx.tenant.id,
      input,
      ctx.tenant.currency,
      uow.tx,
    );
    if (candidates.length === 0) {
      throw new ConflictError('collection.nothing_to_collect', 'No open invoices can be collected');
    }
    assertPreNotificationPeriod(
      candidates,
      input.requestedCollectionDate,
      settings.preNotificationDays,
    );
    const n = await nextCounter(uow, `batch:${new Date().getUTCFullYear()}`);
    const messageId = sepaId(`COL-${new Date().getUTCFullYear()}-${String(n).padStart(4, '0')}`);
    const totalCents = candidates.reduce((sum, c) => sum + c.amountCents, 0);
    const noticeAt = new Date();

    const batch = await uow.tx.collectionBatch.create({
      data: {
        tenantId: ctx.tenant.id,
        messageId,
        requestedCollectionDate: utcDate(input.requestedCollectionDate),
        itemCount: candidates.length,
        totalCents,
        currency: ctx.tenant.currency,
        creditor: {
          name: settings.creditorName,
          creditorId: settings.creditorId,
          iban: settings.creditorIban,
          bic: settings.creditorBic,
        },
        createdById: actorId(ctx.actor),
        items: {
          create: candidates.map((c) => ({
            invoiceId: c.invoiceId,
            mandateId: c.mandateId,
            sequence: c.sequence,
            amountCents: c.amountCents,
            endToEndId: sepaId(c.invoiceNumber),
            remittance: c.remittance.slice(0, 140),
            preNotifiedAt: c.noticeSentAt ?? noticeAt,
          })),
        },
      },
      select: { id: true },
    });
    await queuePreNotifications(
      uow,
      ctx,
      candidates,
      input.requestedCollectionDate,
      settings,
      contactEmail,
    );
    uow.publish({
      type: 'collection.created',
      payload: { batchId: batch.id, messageId, itemCount: candidates.length, totalCents },
    });
    await recordAudit(uow, ctx, {
      action: 'collection.created',
      entityType: 'CollectionBatch',
      entityId: batch.id,
      after: { messageId, itemCount: candidates.length, totalCents },
    });
    return batch.id;
  });
  return getCollection(ctx, batchId);
}

/**
 * One email per debtor (grouped by mandate) for every item whose invoice mail did not already
 * announce the collection. The item's preNotifiedAt is stamped on creation (same transaction).
 */
async function queuePreNotifications(
  uow: UnitOfWork,
  ctx: ServiceContext,
  candidates: Candidate[],
  collectionDate: Date,
  settings: LoadedBillingSettings,
  contactEmail: string,
): Promise<void> {
  const pending = candidates.filter((c) => !c.preNotified);
  const byMandate = new Map<string, Candidate[]>();
  for (const c of pending) byMandate.set(c.mandateId, [...(byMandate.get(c.mandateId) ?? []), c]);
  const locale = ctx.tenant.locale;
  for (const [mandateId, items] of byMandate) {
    const first = items[0]!;
    const [member, mandate] = await Promise.all([
      uow.tx.member.findUniqueOrThrow({
        where: { id: first.memberId },
        select: { email: true, firstName: true },
      }),
      uow.tx.sepaMandate.findUniqueOrThrow({
        where: { id: mandateId },
        select: { ibanEncrypted: true },
      }),
    ]);
    await queueEmail(uow, ctx, {
      template: 'collection.prenotification',
      toEmail: member.email,
      memberId: first.memberId,
      vars: {
        firstName: member.firstName,
        amount: formatMoney(
          items.reduce((sum, c) => sum + c.amountCents, 0),
          ctx.tenant.currency,
          locale,
        ),
        invoiceNumbers: items.map((c) => c.invoiceNumber).join(', '),
        collectionDate: new Intl.DateTimeFormat(locale, {
          dateStyle: 'long',
          timeZone: 'UTC',
        }).format(utcDate(collectionDate)),
        mandateReference: first.mandateReference,
        creditorName: settings.creditorName ?? '',
        creditorId: settings.creditorId ?? '',
        iban: maskIban(decryptIban(mandate.ibanEncrypted)),
        contactEmail,
        locale,
      },
    });
  }
}

// --- Reading ---------------------------------------------------------------------------------

type BatchRow = Prisma.CollectionBatchGetPayload<{
  include: { items: { select: { status: true; sequence: true } } };
}>;

function toBatchView(row: BatchRow): CollectionBatchView {
  return {
    id: row.id,
    messageId: row.messageId,
    status: row.status,
    requestedCollectionDate: row.requestedCollectionDate,
    itemCount: row.itemCount,
    totalCents: row.totalCents,
    currency: row.currency,
    frstCount: row.items.filter((i) => i.sequence === 'FRST').length,
    rcurCount: row.items.filter((i) => i.sequence === 'RCUR').length,
    collectedCount: row.items.filter((i) => i.status === 'COLLECTED').length,
    reversedCount: row.items.filter((i) => i.status === 'REVERSED' || i.status === 'REJECTED')
      .length,
    submittedAt: row.submittedAt,
    processedAt: row.processedAt,
    createdAt: row.createdAt,
  };
}

export async function listCollections(
  ctx: ServiceContext,
  query: {
    limit: number;
    cursor?: string | undefined;
    status?: CollectionBatchView['status'] | undefined;
  },
): Promise<Page<CollectionBatchView>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const rows = await forTenant(ctx.tenant.id).collectionBatch.findMany({
    where: query.status ? { status: query.status } : {},
    include: { items: { select: { status: true, sequence: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return { items: page.map(toBatchView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function getCollection(
  ctx: ServiceContext,
  id: string,
): Promise<CollectionBatchView & { items: CollectionItemView[] }> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const row = await forTenant(ctx.tenant.id).collectionBatch.findFirst({
    where: { id },
    include: {
      items: {
        orderBy: { endToEndId: 'asc' },
        include: {
          invoice: { select: { number: true, member: { select: memberRefSelect } } },
          mandate: { select: { reference: true } },
        },
      },
    },
  });
  if (!row) throw new NotFoundError('Collection batch');
  return {
    ...toBatchView(row),
    items: row.items.map((item) => ({
      id: item.id,
      invoiceId: item.invoiceId,
      invoiceNumber: item.invoice.number,
      member: { id: item.invoice.member.id, displayName: displayName(item.invoice.member) },
      mandateReference: item.mandate.reference,
      sequence: item.sequence,
      amountCents: item.amountCents,
      endToEndId: item.endToEndId,
      status: item.status,
      returnReason: item.returnReason,
      preNotifiedAt: item.preNotifiedAt,
    })),
  };
}

/** Deterministic: items and snapshotted creditor fully determine the file. */
export async function renderCollectionXml(
  tenantId: string,
  batchId: string,
): Promise<{ filename: string; xml: string }> {
  const batch = await forTenant(tenantId).collectionBatch.findFirst({
    where: { id: batchId },
    include: {
      items: {
        where: { status: { in: ['PENDING', 'COLLECTED', 'REVERSED'] } },
        orderBy: { endToEndId: 'asc' },
        include: { mandate: true, invoice: { select: { member: { select: memberRefSelect } } } },
      },
    },
  });
  if (!batch) throw new NotFoundError('Collection batch');
  const creditor = batch.creditor as {
    name: string;
    creditorId: string;
    iban: string;
    bic?: string | null;
  };

  const groups: Pain008Group[] = (['FRST', 'RCUR'] as const).map((sequence) => ({
    sequence,
    items: batch.items
      .filter((item) => item.sequence === sequence)
      .map((item) => ({
        endToEndId: item.endToEndId,
        amountCents: item.amountCents,
        mandateReference: item.mandate.reference,
        mandateSignedAt: item.mandate.signedAt,
        debtorName: item.mandate.accountHolder,
        debtorIban: decryptIban(item.mandate.ibanEncrypted),
        debtorBic: item.mandate.bic,
        remittance: item.remittance,
      })),
  }));

  return {
    filename: `${batch.messageId}.xml`,
    xml: buildPain008({
      messageId: batch.messageId,
      createdAt: batch.createdAt,
      requestedCollectionDate: batch.requestedCollectionDate,
      currency: batch.currency,
      creditor: {
        name: creditor.name,
        creditorId: creditor.creditorId,
        iban: creditor.iban,
        bic: creditor.bic ?? null,
      },
      groups,
    }),
  };
}

export async function downloadCollection(ctx: ServiceContext, id: string) {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const file = await renderCollectionXml(ctx.tenant.id, id);
  await withTenantTransaction(ctx.tenant.id, (uow) =>
    recordAudit(uow, ctx, {
      action: 'collection.downloaded',
      entityType: 'CollectionBatch',
      entityId: id,
    }),
  );
  return file;
}

// --- Lifecycle ----------------------------------------------------------------------------------

export async function submitCollection(
  ctx: ServiceContext,
  id: string,
): Promise<CollectionBatchView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const batch = await uow.tx.collectionBatch.findUnique({
      where: { id },
      include: { items: { include: { mandate: { select: { status: true, reference: true } } } } },
    });
    if (!batch) throw new NotFoundError('Collection batch');
    if (batch.status !== 'CREATED') {
      throw new ConflictError('collection.not_submittable', `Batch is ${batch.status}`);
    }
    const revoked = batch.items.filter(
      (i) => i.status === 'PENDING' && i.mandate.status !== 'ACTIVE',
    );
    if (revoked.length > 0) {
      throw new ConflictError(
        'collection.mandate_revoked',
        `Mandates revoked since creation: ${revoked.map((i) => i.mandate.reference).join(', ')}`,
      );
    }
    await uow.tx.collectionBatch.update({
      where: { id },
      data: { status: 'SUBMITTED', submittedAt: new Date() },
    });
    uow.publish({
      type: 'collection.submitted',
      payload: { batchId: id, messageId: batch.messageId },
    });
    await recordAudit(uow, ctx, {
      action: 'collection.submitted',
      entityType: 'CollectionBatch',
      entityId: id,
    });
  });
  return getCollection(ctx, id);
}

/** The bank accepted the file: first collections turn the mandate into RCUR. */
export async function markCollectionProcessed(
  ctx: ServiceContext,
  id: string,
): Promise<CollectionBatchView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const batch = await uow.tx.collectionBatch.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!batch) throw new NotFoundError('Collection batch');
    if (batch.status !== 'SUBMITTED') {
      throw new ConflictError(
        'collection.not_processable',
        `Batch is ${batch.status}; submit it first`,
      );
    }
    const frst = batch.items
      .filter(
        (item) =>
          item.sequence === 'FRST' && (item.status === 'PENDING' || item.status === 'COLLECTED'),
      )
      .map((item) => item.mandateId);
    if (frst.length > 0) {
      await uow.tx.sepaMandate.updateMany({
        where: { id: { in: frst }, sequence: 'FRST' },
        data: { sequence: 'RCUR', lastCollectedAt: new Date() },
      });
    }
    await uow.tx.collectionBatch.update({
      where: { id },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'collection.processed',
      entityType: 'CollectionBatch',
      entityId: id,
      after: { mandatesToRcur: frst.length },
    });
  });
  return getCollection(ctx, id);
}

export async function cancelCollection(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const batch = await uow.tx.collectionBatch.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!batch) throw new NotFoundError('Collection batch');
    if (batch.status !== 'CREATED' && batch.status !== 'SUBMITTED') {
      throw new ConflictError('collection.not_cancellable', `Batch is ${batch.status}`);
    }
    await uow.tx.collectionItem.updateMany({
      where: { batchId: id, status: 'PENDING' },
      data: { status: 'REJECTED', returnReason: 'batch_cancelled' },
    });
    await uow.tx.collectionBatch.update({ where: { id }, data: { status: 'CANCELLED' } });
    await recordAudit(uow, ctx, {
      action: 'collection.cancelled',
      entityType: 'CollectionBatch',
      entityId: id,
    });
  });
}

// --- Item outcomes (shared with bank reconciliation) -------------------------------------------------

/** Item turned out to be collected: record the payment elsewhere, then call this. */
export async function markItemCollected(
  uow: UnitOfWork,
  itemId: string,
  paymentId: string,
): Promise<void> {
  const item = await uow.tx.collectionItem.update({
    where: { id: itemId },
    data: { status: 'COLLECTED', paymentId },
    select: { mandateId: true, sequence: true },
  });
  // Money arrived, so the bank evidently accepted the first collection.
  await uow.tx.sepaMandate.updateMany({
    where: { id: item.mandateId },
    data: { sequence: 'RCUR', lastCollectedAt: new Date() },
  });
}

/**
 * Storno / R-transaction: a collected item is reversed (payment charged back,
 * invoice reopens); a still-pending one is rejected. Idempotent per item.
 */
export async function reverseCollectionItemInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  itemId: string,
  reason: string | null,
): Promise<{ invoiceId: string; outcome: 'reversed' | 'rejected' | 'unchanged' }> {
  const item = await uow.tx.collectionItem.findUnique({
    where: { id: itemId },
    select: {
      id: true,
      invoiceId: true,
      status: true,
      paymentId: true,
      mandateId: true,
      sequence: true,
    },
  });
  if (!item) throw new NotFoundError('Collection item');
  if (item.status === 'REVERSED' || item.status === 'REJECTED') {
    return { invoiceId: item.invoiceId, outcome: 'unchanged' };
  }
  if (item.status === 'COLLECTED' && item.paymentId) {
    await reversePaymentInTx(uow, ctx, item.paymentId, reason);
    await uow.tx.collectionItem.update({
      where: { id: item.id },
      data: { status: 'REVERSED', returnReason: reason?.slice(0, 300) ?? null },
    });
    await revertMandateToFirst(uow, item);
    return { invoiceId: item.invoiceId, outcome: 'reversed' };
  }
  await uow.tx.collectionItem.update({
    where: { id: item.id },
    data: { status: 'REJECTED', returnReason: reason?.slice(0, 300) ?? null },
  });
  await revertMandateToFirst(uow, item);
  return { invoiceId: item.invoiceId, outcome: 'rejected' };
}

/**
 * SEPA: a mandate only becomes RCUR once a first collection has succeeded. If that
 * FRST collection is returned and nothing else under the mandate ever succeeded,
 * the next collection must be FRST again.
 */
async function revertMandateToFirst(
  uow: UnitOfWork,
  item: { id: string; mandateId: string; sequence: 'FRST' | 'RCUR' },
): Promise<void> {
  if (item.sequence !== 'FRST') return;
  const stillGood = await uow.tx.collectionItem.count({
    where: {
      mandateId: item.mandateId,
      id: { not: item.id },
      OR: [{ status: 'COLLECTED' }, { status: 'PENDING', batch: { status: 'PROCESSED' } }],
    },
  });
  if (stillGood > 0) return;
  await uow.tx.sepaMandate.updateMany({
    where: { id: item.mandateId, sequence: 'RCUR' },
    data: { sequence: 'FRST', lastCollectedAt: null },
  });
}

export async function reverseCollectionItem(
  ctx: ServiceContext,
  itemId: string,
  input: { reason?: string | undefined; reasonCode?: string | undefined },
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const reason = [input.reasonCode, input.reason].filter(Boolean).join(' ') || null;
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const result = await reverseCollectionItemInTx(uow, ctx, itemId, reason);
    await recordAudit(uow, ctx, {
      action: 'collection.item_reversed',
      entityType: 'CollectionItem',
      entityId: itemId,
      after: { outcome: result.outcome, reason },
    });
  });
}
