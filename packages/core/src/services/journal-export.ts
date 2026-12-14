import { PERMISSIONS, type IncomeCategory, type JournalExportQuery } from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { ValidationError } from '../errors';
import { localDate } from '../finance/tab-schedule';
import { displayName } from './auth-service';
import { loadBillingSettings } from './billing-settings-service';
import { csvCell } from './full-export';
import { orderReference } from './ticket-service';

/**
 * Bookkeeping journal: one flat list of everything that moved on the books in
 * a period, so a treasurer can hand it to an accountant or import it into a
 * bookkeeping package without opening each invoice. Columns are documented in
 * `docs/bookkeeping-export.md`.
 *
 *   INVOICE      +amount   an invoice was issued (receivable)
 *   CREDIT_NOTE  -amount   a credit note (all or part of an invoice), dated on its issue date;
 *                          reference = credit note number, invoice_number = the invoice
 *   VOID         -amount   an invoice was voided (never should have existed)
 *   PAYMENT      +amount   money received (bank, iDEAL, direct debit, cash), dated when it arrived;
 *                          kept when the payment is later charged back
 *   PAYMENT_REVERSED -amount a received payment was charged back (storno, bounced transfer),
 *                          dated on the reversal
 *   REFUND       -amount   money paid back
 *   TICKET_SALE  +amount   a public ticket order was paid (the order is the receivable)
 *   TICKET_CANCELLED -amount a paid ticket order was cancelled (refund follows as REFUND)
 *   EXPENSE      -amount   one line of an approved expense claim (declaratie), dated on the
 *                          approval; `category`/`ledger_code` say where the cost is booked
 *   EXPENSE_PAYOUT -amount an expense claim was paid out (method BATCH = pain.001 batch,
 *                          MANUAL = paid by hand), dated on the payment; kept when it comes back
 *   EXPENSE_PAYOUT_RETURNED +amount a paid-out transfer came back (wrong IBAN, closed account)
 *   BANK         ±amount   a bank statement line the app has no other row for: still unmatched
 *                          (status UNMATCHED; becomes a PAYMENT once matched), or ignored by the
 *                          treasurer as other income or cost (status IGNORED). Lines ignored as
 *                          "already booked" (a Mollie settlement, a transfer between own
 *                          accounts) are left out, so nothing is counted twice.
 *
 * History is append-only: a later event (chargeback, returned payout, credit note) adds its own
 * row on its own date and never changes or removes a row of an earlier period. Only the `status`
 * and `member` columns show the current state (a name becomes "(anonymised)"). The exception is
 * an UNMATCHED bank line that is matched later: its BANK row becomes a PAYMENT row on the same
 * date for the same amount.
 *
 * Dates are the association's local calendar dates.
 *
 * Columns, in order (new columns are only ever appended so existing imports keep working):
 *   date, type, reference (invoice / payment / order / claim number), invoice_number, member,
 *   description, amount (signed), currency, method, status, category, ledger_code.
 *   category: the expense category on EXPENSE rows; the income category (DUES, ACTIVITIES,
 *   TICKETS, OTHER) on INVOICE, CREDIT_NOTE, VOID, TICKET_SALE and TICKET_CANCELLED rows.
 *   ledger_code: the expense category's ledger account, or the one set per income category in
 *   the billing settings.
 */

const MAX_DAYS = 366;
const MAX_ROWS = 50_000;

export const JOURNAL_COLUMNS = [
  'date',
  'type',
  'reference',
  'invoice_number',
  'member',
  'description',
  'amount',
  'currency',
  'method',
  'status',
  'category',
  'ledger_code',
] as const;

interface JournalRow {
  date: string;
  sortAt: number;
  type:
    | 'INVOICE'
    | 'CREDIT_NOTE'
    | 'VOID'
    | 'PAYMENT'
    | 'PAYMENT_REVERSED'
    | 'REFUND'
    | 'TICKET_SALE'
    | 'TICKET_CANCELLED'
    | 'EXPENSE'
    | 'EXPENSE_PAYOUT'
    | 'EXPENSE_PAYOUT_RETURNED'
    | 'BANK';
  reference: string;
  invoiceNumber: string;
  member: string;
  description: string;
  cents: number;
  currency: string;
  method: string;
  status: string;
  category?: string;
  ledgerCode?: string;
}

const isoDay = (date: Date, timeZone: string): string => {
  const d = localDate(date, timeZone);
  return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
};

const memberName = (
  m: (Parameters<typeof displayName>[0] & { anonymizedAt: Date | null }) | null,
): string => (!m ? '' : m.anonymizedAt ? '(anonymised)' : displayName(m));

const memberRef = {
  select: {
    id: true,
    firstName: true,
    preferredName: true,
    namePrefix: true,
    lastName: true,
    anonymizedAt: true,
  },
} as const;

const ticketOrderSelect = {
  id: true,
  status: true,
  quantity: true,
  totalCents: true,
  currency: true,
  paidAt: true,
  cancelledAt: true,
  buyerName: true,
  purgedAt: true,
  member: memberRef,
  ticketType: { select: { name: true } },
  activity: { select: { title: true } },
} as const;

/** Income category of an invoice, from the source of its own charge. */
const incomeCategoryOf = (charges: Array<{ source: string }>): IncomeCategory => {
  switch (charges[0]?.source) {
    case 'MEMBERSHIP':
      return 'DUES';
    case 'TAB':
    case 'ACTIVITY':
      return 'ACTIVITIES';
    default:
      return 'OTHER';
  }
};

const payoutItemSelect = {
  amountCents: true,
  paidAt: true,
  returnedAt: true,
  returnReason: true,
  status: true,
  claim: { select: { number: true, description: true, currency: true, member: memberRef } },
} as const;

/** Ticket buyers are not members: their name until the retention purge, then a marker. */
const buyer = (o: { buyerName: string | null; purgedAt: Date | null }): string =>
  o.purgedAt ? '(purged)' : (o.buyerName ?? '');

export async function buildJournalRows(
  ctx: ServiceContext,
  range: JournalExportQuery,
): Promise<JournalRow[]> {
  const days = (range.to.getTime() - range.from.getTime()) / 86_400_000;
  if (days > MAX_DAYS) {
    throw new ValidationError('Choose a period of at most one year', [
      { path: 'to', message: 'Choose a period of at most one year' },
    ]);
  }
  const tz = ctx.tenant.timezone;
  const db = forTenant(ctx.tenant.id);
  // Whole days: from 00:00 of the first day to the end of the last (UTC bounds are close enough for
  // a day filter; the printed date uses the association's timezone).
  const from = new Date(
    Date.UTC(range.from.getUTCFullYear(), range.from.getUTCMonth(), range.from.getUTCDate()),
  );
  const to = new Date(
    Date.UTC(range.to.getUTCFullYear(), range.to.getUTCMonth(), range.to.getUTCDate()) + 86_400_000,
  );
  const take = MAX_ROWS;

  const settings = await loadBillingSettings(ctx.tenant.id);
  const ledgerCode = (category: IncomeCategory): string => settings.ledgerCodes[category] ?? '';
  const invoiceSources = { select: { source: true }, take: 1 } as const;

  const [
    issued,
    voided,
    creditNotes,
    payments,
    reversals,
    refunds,
    ticketSales,
    ticketCancels,
    approvedClaims,
    batchPayouts,
    returnedPayouts,
    manualPayouts,
    bankLines,
  ] = await Promise.all([
    db.invoice.findMany({
      where: { issueDate: { gte: from, lt: to } },
      select: {
        id: true,
        number: true,
        issueDate: true,
        description: true,
        totalCents: true,
        currency: true,
        status: true,
        member: memberRef,
        charges: invoiceSources,
      },
      orderBy: { number: 'asc' },
      take,
    }),
    db.invoice.findMany({
      where: { status: 'VOID', voidedAt: { gte: from, lt: to } },
      select: {
        number: true,
        voidedAt: true,
        voidReason: true,
        description: true,
        totalCents: true,
        currency: true,
        status: true,
        member: memberRef,
        charges: invoiceSources,
      },
      take,
    }),
    db.creditNote.findMany({
      where: { issueDate: { gte: from, lt: to } },
      select: {
        number: true,
        issueDate: true,
        createdAt: true,
        amountCents: true,
        currency: true,
        reason: true,
        invoice: {
          select: {
            number: true,
            description: true,
            status: true,
            member: memberRef,
            charges: invoiceSources,
          },
        },
      },
      orderBy: { number: 'asc' },
      take,
    }),
    db.payment.findMany({
      // Everything that arrived, also when it went back later: a refund or a chargeback is its
      // own (negative) row on its own date.
      where: {
        status: { in: ['PAID', 'REFUNDED', 'CHARGED_BACK'] },
        paidAt: { gte: from, lt: to },
      },
      select: {
        id: true,
        paidAt: true,
        provider: true,
        providerMethod: true,
        providerPaymentId: true,
        description: true,
        amountCents: true,
        currency: true,
        member: memberRef,
        ticketOrderId: true,
        ticketOrder: { select: { buyerName: true, purgedAt: true } },
        allocations: { select: { charge: { select: { invoice: { select: { number: true } } } } } },
      },
      take,
    }),
    db.payment.findMany({
      where: { status: 'CHARGED_BACK', reversedAt: { gte: from, lt: to } },
      select: {
        id: true,
        reversedAt: true,
        provider: true,
        providerMethod: true,
        providerPaymentId: true,
        failureReason: true,
        amountCents: true,
        currency: true,
        member: memberRef,
        ticketOrderId: true,
        ticketOrder: { select: { buyerName: true, purgedAt: true } },
        allocations: { select: { charge: { select: { invoice: { select: { number: true } } } } } },
      },
      take,
    }),
    db.refund.findMany({
      where: { status: 'REFUNDED', refundedAt: { gte: from, lt: to } },
      select: {
        id: true,
        refundedAt: true,
        amountCents: true,
        currency: true,
        reason: true,
        payment: {
          select: {
            provider: true,
            providerMethod: true,
            providerPaymentId: true,
            member: memberRef,
            ticketOrderId: true,
            ticketOrder: { select: { buyerName: true, purgedAt: true } },
            allocations: {
              select: { charge: { select: { invoice: { select: { number: true } } } } },
            },
          },
        },
      },
      take,
    }),
    db.ticketOrder.findMany({
      where: { paidAt: { gte: from, lt: to }, totalCents: { gt: 0 } },
      select: ticketOrderSelect,
      take,
    }),
    db.ticketOrder.findMany({
      where: {
        status: 'CANCELLED',
        paidAt: { not: null },
        cancelledAt: { gte: from, lt: to },
        totalCents: { gt: 0 },
      },
      select: ticketOrderSelect,
      take,
    }),
    db.expenseClaim.findMany({
      // Approval books the cost; a later return to APPROVED (bounced payout) keeps it booked.
      where: { status: { in: ['APPROVED', 'PAYING', 'PAID'] }, decidedAt: { gte: from, lt: to } },
      select: {
        number: true,
        decidedAt: true,
        currency: true,
        status: true,
        member: memberRef,
        lines: {
          select: {
            description: true,
            amountCents: true,
            category: { select: { name: true, ledgerCode: true } },
          },
          orderBy: { position: 'asc' },
        },
      },
      orderBy: { number: 'asc' },
      take,
    }),
    db.payoutItem.findMany({
      where: { paidAt: { gte: from, lt: to } },
      select: payoutItemSelect,
      take,
    }),
    db.payoutItem.findMany({
      where: { paidAt: { not: null }, returnedAt: { gte: from, lt: to } },
      select: payoutItemSelect,
      take,
    }),
    db.expenseClaim.findMany({
      where: { status: 'PAID', paidVia: 'MANUAL', paidAt: { gte: from, lt: to } },
      select: {
        number: true,
        paidAt: true,
        paidVia: true,
        description: true,
        totalCents: true,
        currency: true,
        status: true,
        member: memberRef,
      },
      orderBy: { number: 'asc' },
      take,
    }),
    db.bankLine.findMany({
      where: {
        bookingDate: { gte: from, lt: to },
        OR: [{ status: 'UNMATCHED' }, { status: 'IGNORED', inJournal: true }],
      },
      select: {
        id: true,
        bookingDate: true,
        createdAt: true,
        direction: true,
        amountCents: true,
        currency: true,
        counterpartyName: true,
        endToEndId: true,
        remittance: true,
        note: true,
        status: true,
      },
      take,
    }),
  ]);

  const numbers = (
    allocations: Array<{ charge: { invoice: { number: string } | null } }>,
  ): string =>
    [
      ...new Set(allocations.map((a) => a.charge.invoice?.number).filter((n): n is string => !!n)),
    ].join(' ');

  const income = (charges: Array<{ source: string }>) => {
    const category = incomeCategoryOf(charges);
    return { category, ledgerCode: ledgerCode(category) };
  };

  const rows: JournalRow[] = [];
  for (const i of issued) {
    rows.push({
      date: i.issueDate.toISOString().slice(0, 10), // issue dates are calendar dates (no time zone)
      sortAt: i.issueDate.getTime(),
      type: 'INVOICE',
      reference: i.number,
      invoiceNumber: i.number,
      member: memberName(i.member),
      description: i.description ?? '',
      cents: i.totalCents,
      currency: i.currency,
      method: '',
      status: i.status,
      ...income(i.charges),
    });
  }
  for (const i of voided) {
    rows.push({
      date: isoDay(i.voidedAt!, tz),
      sortAt: i.voidedAt!.getTime(),
      type: 'VOID',
      reference: i.number,
      invoiceNumber: i.number,
      member: memberName(i.member),
      description: i.voidReason ?? i.description ?? '',
      cents: -i.totalCents,
      currency: i.currency,
      method: '',
      status: i.status,
      ...income(i.charges),
    });
  }
  for (const c of creditNotes) {
    rows.push({
      date: c.issueDate.toISOString().slice(0, 10), // a calendar date, like the invoice date
      sortAt: c.createdAt.getTime(),
      type: 'CREDIT_NOTE',
      reference: c.number,
      invoiceNumber: c.invoice.number,
      member: memberName(c.invoice.member),
      description: c.reason ?? c.invoice.description ?? '',
      cents: -c.amountCents,
      currency: c.currency,
      method: '',
      status: c.invoice.status,
      ...income(c.invoice.charges),
    });
  }
  for (const p of payments) {
    rows.push({
      date: isoDay(p.paidAt!, tz),
      sortAt: p.paidAt!.getTime(),
      type: 'PAYMENT',
      reference: p.providerPaymentId ?? p.id,
      invoiceNumber: p.ticketOrderId ? orderReference(p.ticketOrderId) : numbers(p.allocations),
      member: p.ticketOrder && !p.member ? buyer(p.ticketOrder) : memberName(p.member),
      description: p.description ?? '',
      cents: p.amountCents,
      currency: p.currency,
      method: p.providerMethod ?? p.provider,
      status: 'PAID',
    });
  }
  for (const p of reversals) {
    rows.push({
      date: isoDay(p.reversedAt!, tz),
      sortAt: p.reversedAt!.getTime(),
      type: 'PAYMENT_REVERSED',
      reference: p.providerPaymentId ?? p.id,
      invoiceNumber: p.ticketOrderId ? orderReference(p.ticketOrderId) : numbers(p.allocations),
      member: p.ticketOrder && !p.member ? buyer(p.ticketOrder) : memberName(p.member),
      description: p.failureReason ?? '',
      cents: -p.amountCents,
      currency: p.currency,
      method: p.providerMethod ?? p.provider,
      status: 'CHARGED_BACK',
    });
  }
  for (const r of refunds) {
    rows.push({
      date: isoDay(r.refundedAt!, tz),
      sortAt: r.refundedAt!.getTime(),
      type: 'REFUND',
      reference: r.payment.providerPaymentId ?? r.id,
      invoiceNumber: r.payment.ticketOrderId
        ? orderReference(r.payment.ticketOrderId)
        : numbers(r.payment.allocations),
      member:
        r.payment.ticketOrder && !r.payment.member
          ? buyer(r.payment.ticketOrder)
          : memberName(r.payment.member),
      description: r.reason ?? '',
      cents: -r.amountCents,
      currency: r.currency,
      method: r.payment.providerMethod ?? r.payment.provider,
      status: 'REFUNDED',
    });
  }
  const ticketRow = (
    o: (typeof ticketSales)[number],
    type: 'TICKET_SALE' | 'TICKET_CANCELLED',
    at: Date,
  ): JournalRow => ({
    date: isoDay(at, tz),
    sortAt: at.getTime(),
    type,
    reference: orderReference(o.id),
    invoiceNumber: orderReference(o.id),
    member: o.member ? memberName(o.member) : buyer(o),
    description: `${o.activity.title} - ${o.ticketType.name} x ${o.quantity}`,
    cents: type === 'TICKET_SALE' ? o.totalCents : -o.totalCents,
    currency: o.currency,
    method: '',
    status: o.status,
    category: 'TICKETS',
    ledgerCode: ledgerCode('TICKETS'),
  });
  for (const o of ticketSales) rows.push(ticketRow(o, 'TICKET_SALE', o.paidAt!));
  for (const o of ticketCancels) rows.push(ticketRow(o, 'TICKET_CANCELLED', o.cancelledAt!));
  for (const c of approvedClaims) {
    for (const line of c.lines) {
      rows.push({
        date: isoDay(c.decidedAt!, tz),
        sortAt: c.decidedAt!.getTime(),
        type: 'EXPENSE',
        reference: c.number,
        invoiceNumber: '',
        member: memberName(c.member),
        description: `${c.number} ${line.description}`,
        cents: -line.amountCents,
        currency: c.currency,
        method: '',
        status: c.status,
        category: line.category.name,
        ledgerCode: line.category.ledgerCode ?? '',
      });
    }
  }
  for (const item of batchPayouts) {
    rows.push({
      date: isoDay(item.paidAt!, tz),
      sortAt: item.paidAt!.getTime(),
      type: 'EXPENSE_PAYOUT',
      reference: item.claim.number,
      invoiceNumber: '',
      member: memberName(item.claim.member),
      description: `${item.claim.number} ${item.claim.description}`,
      cents: -item.amountCents,
      currency: item.claim.currency,
      method: 'BATCH',
      status: item.status,
    });
  }
  for (const item of returnedPayouts) {
    rows.push({
      date: isoDay(item.returnedAt!, tz),
      sortAt: item.returnedAt!.getTime(),
      type: 'EXPENSE_PAYOUT_RETURNED',
      reference: item.claim.number,
      invoiceNumber: '',
      member: memberName(item.claim.member),
      description: `${item.claim.number} ${item.returnReason ?? item.claim.description}`,
      cents: item.amountCents,
      currency: item.claim.currency,
      method: 'BATCH',
      status: item.status,
    });
  }
  for (const c of manualPayouts) {
    rows.push({
      date: isoDay(c.paidAt!, tz),
      sortAt: c.paidAt!.getTime(),
      type: 'EXPENSE_PAYOUT',
      reference: c.number,
      invoiceNumber: '',
      member: memberName(c.member),
      description: `${c.number} ${c.description}`,
      cents: -c.totalCents,
      currency: c.currency,
      method: c.paidVia ?? '',
      status: c.status,
    });
  }
  for (const line of bankLines) {
    rows.push({
      date: line.bookingDate!.toISOString().slice(0, 10), // a calendar date from the bank
      sortAt: line.createdAt.getTime(),
      type: 'BANK',
      reference: line.endToEndId ?? '',
      invoiceNumber: '',
      member: line.counterpartyName ?? '',
      description: [line.remittance, line.status === 'IGNORED' ? line.note : null]
        .filter(Boolean)
        .join(' / '),
      cents: line.direction === 'CREDIT' ? line.amountCents : -line.amountCents,
      currency: line.currency,
      method: 'BANK',
      status: line.status,
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.sortAt - b.sortAt);
}

/**
 * CSV for Excel: Dutch associations get `;` and a decimal comma (what Dutch
 * Excel opens correctly), everyone else `,` and a decimal point. UTF-8 with a
 * BOM so accents survive.
 */
export async function exportJournalCsv(
  ctx: ServiceContext,
  range: JournalExportQuery,
): Promise<{ filename: string; body: string }> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const rows = await buildJournalRows(ctx, range);
  const nl = ctx.tenant.locale.toLowerCase().startsWith('nl');
  const sep = nl ? ';' : ',';
  const money = (cents: number): string => {
    const text = (cents / 100).toFixed(2);
    return nl ? text.replace('.', ',') : text;
  };
  const cell = (value: string): string => {
    const quoted = csvCell(value);
    // csvCell only quotes for `,`; a `;` separator needs the same protection.
    return nl && quoted.includes(';') && !quoted.startsWith('"') ? `"${quoted}"` : quoted;
  };
  const lines = [JOURNAL_COLUMNS.join(sep)];
  for (const r of rows) {
    lines.push(
      [
        r.date,
        r.type,
        cell(r.reference),
        cell(r.invoiceNumber),
        cell(r.member),
        cell(r.description),
        money(r.cents),
        r.currency,
        cell(r.method),
        r.status,
        cell(r.category ?? ''),
        cell(r.ledgerCode ?? ''),
      ].join(sep),
    );
  }
  const day = (d: Date): string => d.toISOString().slice(0, 10);
  return {
    filename: `journal-${day(range.from)}-${day(range.to)}.csv`,
    body: `\uFEFF${lines.join('\r\n')}\r\n`,
  };
}
