import type { Prisma } from '@memberadmin/database';

/**
 * Shared rules for the "unpaid dues make a member inactive" feature, used by
 * the nightly job (`membership-expiry-service`) and by the reactivation that
 * runs when a payment arrives (`membership-reactivation`).
 */

const DAY = 86_400_000;

/** Status-history reasons. The SPA maps these exact strings to localised labels. */
export const UNPAID_EXPIRY_REASON = 'Unpaid contribution';
export const PAID_REACTIVATION_REASON = 'Paid outstanding contribution';

/** The member is warned this many days before the membership is deactivated. */
export const EXPIRY_WARNING_DAYS = 7;

/** Memberships the job may expire; PENDING ones are still waiting for their first payment. */
export const EXPIRABLE_MEMBERSHIP = ['ACTIVE', 'PAST_DUE'] as const;

/** Direct debit already on its way: the bank may still collect it. */
export const NOT_IN_FLIGHT: Prisma.InvoiceWhereInput = {
  NOT: {
    collectionItems: {
      some: { status: 'PENDING', batch: { status: { in: ['CREATED', 'SUBMITTED'] } } },
    },
  },
};

/** Calendar date (YYYY-MM-DD) of an instant in the association's timezone. */
export function localDay(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`);

/**
 * Whole calendar days between the due date and `now`, both read in the
 * association's timezone, so "30 days" flips at local midnight rather than
 * 30×24 h after the due instant.
 */
export function localDaysOverdue(dueAt: Date, now: Date, timeZone: string): number {
  return Math.round(
    (dayStart(localDay(now, timeZone)) - dayStart(localDay(dueAt, timeZone))) / DAY,
  );
}

/** The local date `days` after the due date, as YYYY-MM-DD. */
export function localDayAfterDue(dueAt: Date, days: number, timeZone: string): string {
  return new Date(dayStart(localDay(dueAt, timeZone)) + days * DAY).toISOString().slice(0, 10);
}

/** The later of two YYYY-MM-DD dates. */
export const laterDay = (a: string, b: string): string => (a >= b ? a : b);

/** Today (local) plus `days`, as YYYY-MM-DD. */
export function localDayFromNow(now: Date, days: number, timeZone: string): string {
  return new Date(dayStart(localDay(now, timeZone)) + days * DAY).toISOString().slice(0, 10);
}
