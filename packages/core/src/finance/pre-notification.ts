/**
 * SEPA pre-notification (vooraankondiging) date rules, pure so they are easy to test.
 * A debtor must be told amount, date, mandate and creditor ID at least
 * `preNotificationDays` calendar days before the collection.
 */
const DAY = 86_400_000;

export const utcDay = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export function rollToBusinessDay(date: Date): Date {
  const out = utcDay(date);
  while (out.getUTCDay() === 0 || out.getUTCDay() === 6) out.setUTCDate(out.getUTCDate() + 1);
  return out;
}

/** First collection date that still honours the pre-notification period when announced now. */
export function earliestNotifiedCollection(now: Date, preNotificationDays: number): Date {
  return rollToBusinessDay(new Date(utcDay(now).getTime() + preNotificationDays * DAY));
}

/**
 * Collection date to announce in the invoice mail: invoice date + offset, rolled to a business
 * day. Null when no offset is configured or when that date is too close to still be announced
 * `preNotificationDays` ahead (the batch then sends its own notice).
 */
export function plannedCollectionDate(
  issueDate: Date,
  offsetDays: number | null,
  preNotificationDays: number,
  now: Date = new Date(),
): Date | null {
  if (offsetDays === null) return null;
  const planned = rollToBusinessDay(new Date(utcDay(issueDate).getTime() + offsetDays * DAY));
  const limit = utcDay(new Date(utcDay(now).getTime() + preNotificationDays * DAY));
  return planned < limit ? null : planned;
}

export interface InvoicePreNotice {
  plannedCollectionDate: Date | null;
  preNotifiedAt: Date | null;
  preNotifiedCents: number | null;
}

/** The invoice mail already announced this collection (date not earlier, amount not higher). */
export function coveredByInvoiceNotice(
  invoice: InvoicePreNotice,
  collectionDate: Date,
  amountCents: number,
): boolean {
  return (
    !!invoice.preNotifiedAt &&
    !!invoice.plannedCollectionDate &&
    invoice.preNotifiedCents !== null &&
    utcDay(collectionDate) >= utcDay(invoice.plannedCollectionDate) &&
    amountCents <= invoice.preNotifiedCents
  );
}
