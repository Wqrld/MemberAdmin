/**
 * When the activity tab is billed. Pure date maths, so the scheduler, the
 * "next billing" line shown to members and the tests all agree.
 *
 * A "period" is the calendar month (MONTHLY) or the quarter (QUARTERLY) in the
 * association's timezone. A scheduled run exists at most once per period: its
 * key (`tab-2026-11`, `tab-2026-Q4`) is the idempotency guard, and a run that
 * was missed (worker down on the billing day) is caught up on a later day of
 * the same period.
 */
export type ScheduledTabMode = 'MONTHLY' | 'QUARTERLY';

export interface LocalDate {
  year: number;
  /** 1..12 */
  month: number;
  day: number;
}

/** Calendar date of `date` in `timeZone`. */
export function localDate(date: Date, timeZone: string): LocalDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

const QUARTER_START_MONTHS = [1, 4, 7, 10];

/** Period key for a month, or null when a quarterly association does not bill that month. */
export function tabPeriodKey(mode: ScheduledTabMode, year: number, month: number): string | null {
  if (mode === 'MONTHLY') return `tab-${year}-${String(month).padStart(2, '0')}`;
  if (!QUARTER_START_MONTHS.includes(month)) return null;
  return `tab-${year}-Q${Math.floor((month - 1) / 3) + 1}`;
}

const iso = (year: number, month: number, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Key of the run due today, or null: not a billing month, before the billing day, or already run. */
export function dueTabPeriodKey(
  mode: ScheduledTabMode,
  billingDay: number,
  today: LocalDate,
  alreadyRun: ReadonlySet<string>,
): string | null {
  if (today.day < billingDay) return null;
  const key = tabPeriodKey(mode, today.year, today.month);
  if (!key || alreadyRun.has(key)) return null;
  return key;
}

/** Next date (YYYY-MM-DD) a scheduled run bills, counting a run that is still due today. */
export function nextTabBillingDate(
  mode: ScheduledTabMode,
  billingDay: number,
  today: LocalDate,
  alreadyRun: ReadonlySet<string>,
): string {
  let { year, month } = today;
  for (let step = 0; step < 15; step += 1) {
    const key = tabPeriodKey(mode, year, month);
    if (key && !alreadyRun.has(key)) {
      const date = iso(year, month, billingDay);
      // A run that is due this month and whose day has passed still happens today.
      if (date >= iso(today.year, today.month, today.day)) return date;
      if (year === today.year && month === today.month)
        return iso(today.year, today.month, today.day);
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return iso(today.year, today.month, billingDay);
}
