import { PERMISSIONS, type JournalExportQuery } from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { ValidationError } from '../errors';
import { localDate } from '../finance/tab-schedule';
import { displayName } from './auth-service';
import { csvCell } from './full-export';
import { orderReference } from './ticket-service';

/**
 * Bookkeeping journal: one flat list of everything that moved on the books in
 * a period, so a treasurer can hand it to an accountant or import it into a
 * bookkeeping package without opening each invoice. Columns are documented in
 * `docs/bookkeeping-export.md`.
 *
 *   INVOICE      +amount   an invoice was issued (receivable)
 *   CREDIT_NOTE  -amount   an invoice was credited
 *   VOID         -amount   an invoice was voided (never should have existed)
 *   PAYMENT      +amount   money received (bank, iDEAL, direct debit, cash)
 *   REFUND       -amount   money paid back
 *   TICKET_SALE  +amount   a public ticket order was paid (the order is the receivable)
 *   TICKET_CANCELLED -amount a paid ticket order was cancelled (refund follows as REFUND)
 *   EXPENSE      -amount   one line of an approved expense claim (declaratie), dated on the
 *                          approval; `category`/`ledger_code` say where the cost is booked
 *   EXPENSE_PAYOUT -amount an expense claim was paid out (method BATCH = pain.001 batch,
 *                          MANUAL = paid by hand), dated on the payment
 *
 * Dates are the association's local calendar dates.
 *
 * Columns, in order (new columns are only ever appended so existing imports keep working):
 *   date, type, reference (invoice / payment / order / claim number), invoice_number, member,
 *   description, amount (signed), currency, method, status, category (expense category name,
 *   EXPENSE rows only), ledger_code (the category's ledger account, EXPENSE rows only).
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
    | 'REFUND'
    | 'TICKET_SALE'
    | 'TICKET_CANCELLED'
    | 'EXPENSE'
    | 'EXPENSE_PAYOUT';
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

const memberName = (m: Parameters<typeof displayName>[0] & { anonymizedAt: Date | null } | null): string =>
  !m ? '' : m.anonymizedAt ? '(anonymised)' : displayName(m);

const memberRef = {
  select: { id: true, firstName: true, preferredName: true, namePrefix: true, lastName: true, anonymizedAt: true },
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

/** Ticket buyers are not members: their name until the retention purge, then a marker. */
const buyer = (o: { buyerName: string | null; purgedAt: Date | null }): string =>
  o.purgedAt ? '(purged)' : (o.buyerName ?? '');

export async function buildJournalRows(ctx: ServiceContext, range: JournalExportQuery): Promise<JournalRow[]> {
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
  const from = new Date(Date.UTC(range.from.getUTCFullYear(), range.from.getUTCMonth(), range.from.getUTCDate()));
  const to = new Date(Date.UTC(range.to.getUTCFullYear(), range.to.getUTCMonth(), range.to.getUTCDate()) + 86_400_000);
  const take = MAX_ROWS;

  const [issued, reversed, payments, refunds, ticketSales, ticketCancels, approvedClaims, paidClaims] = await Promise.all([
    db.invoice.findMany({
      where: { issueDate: { gte: from, lt: to } },
      select: { id: true, number: true, issueDate: true, description: true, totalCents: true, currency: true, status: true, member: memberRef },
      orderBy: { number: 'asc' },
      take,
    }),
    db.invoice.findMany({
      where: { status: { in: ['VOID', 'CREDITED'] }, voidedAt: { gte: from, lt: to } },
      select: { number: true, voidedAt: true, voidReason: true, description: true, totalCents: true, currency: true, status: true, member: memberRef },
      take,
    }),
    db.payment.findMany({
      // A refunded payment still arrived; its refund is its own (negative) row.
      where: { status: { in: ['PAID', 'REFUNDED'] }, paidAt: { gte: from, lt: to } },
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
            allocations: { select: { charge: { select: { invoice: { select: { number: true } } } } } },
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
      where: { status: 'CANCELLED', paidAt: { not: null }, cancelledAt: { gte: from, lt: to }, totalCents: { gt: 0 } },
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
    db.expenseClaim.findMany({
      where: { status: 'PAID', paidAt: { gte: from, lt: to } },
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
  ]);

  const numbers = (allocations: Array<{ charge: { invoice: { number: string } | null } }>): string =>
    [...new Set(allocations.map((a) => a.charge.invoice?.number).filter((n): n is string => !!n))].join(' ');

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
    });
  }
  for (const i of reversed) {
    rows.push({
      date: isoDay(i.voidedAt!, tz),
      sortAt: i.voidedAt!.getTime(),
      type: i.status === 'CREDITED' ? 'CREDIT_NOTE' : 'VOID',
      reference: i.number,
      invoiceNumber: i.number,
      member: memberName(i.member),
      description: i.voidReason ?? i.description ?? '',
      cents: -i.totalCents,
      currency: i.currency,
      method: '',
      status: i.status,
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
  for (const r of refunds) {
    rows.push({
      date: isoDay(r.refundedAt!, tz),
      sortAt: r.refundedAt!.getTime(),
      type: 'REFUND',
      reference: r.payment.providerPaymentId ?? r.id,
      invoiceNumber: r.payment.ticketOrderId ? orderReference(r.payment.ticketOrderId) : numbers(r.payment.allocations),
      member: r.payment.ticketOrder && !r.payment.member ? buyer(r.payment.ticketOrder) : memberName(r.payment.member),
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
  for (const c of paidClaims) {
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
