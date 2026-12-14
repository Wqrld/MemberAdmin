import type { AgeDiscount, DuesPeriodKind } from '@memberadmin/contracts';

/** Billing period arithmetic. All dates are UTC midnight "calendar dates". */

export interface PeriodInfo {
  kind: DuesPeriodKind;
  start: Date;
  /** Last day of the period (inclusive), UTC midnight. */
  end: Date;
  months: number;
}

const utc = (year: number, month0: number, day: number): Date =>
  new Date(Date.UTC(year, month0, day));

export function periodKindOf(key: string): DuesPeriodKind | null {
  if (key === 'once') return 'ONE_TIME';
  if (/^\d{4}$/.test(key)) return 'YEARLY';
  if (/^\d{4}-S[12]$/.test(key)) return 'SEMESTER';
  if (/^\d{4}-Q[1-4]$/.test(key)) return 'QUARTERLY';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) return 'MONTHLY';
  return null;
}

/** Parses a period key. `once` spans from `now` until far in the future. */
export function parsePeriod(key: string, now: Date = new Date()): PeriodInfo | null {
  const kind = periodKindOf(key);
  if (!kind) return null;
  if (kind === 'ONE_TIME') {
    const start = utc(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return { kind, start, end: utc(9999, 11, 31), months: 12 };
  }
  const year = Number(key.slice(0, 4));
  switch (kind) {
    case 'YEARLY':
      return { kind, start: utc(year, 0, 1), end: utc(year, 11, 31), months: 12 };
    case 'SEMESTER': {
      const first = key.endsWith('S1');
      return {
        kind,
        start: utc(year, first ? 0 : 6, 1),
        end: first ? utc(year, 5, 30) : utc(year, 11, 31),
        months: 6,
      };
    }
    case 'QUARTERLY': {
      const q = Number(key.slice(-1)) - 1;
      return { kind, start: utc(year, q * 3, 1), end: utc(year, q * 3 + 3, 0), months: 3 };
    }
    case 'MONTHLY': {
      const m = Number(key.slice(5, 7)) - 1;
      return { kind, start: utc(year, m, 1), end: utc(year, m + 1, 0), months: 1 };
    }
  }
}

/** Whole years between a birth date and a reference date. */
export function ageOn(dateOfBirth: Date, reference: Date): number {
  let age = reference.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const beforeBirthday =
    reference.getUTCMonth() < dateOfBirth.getUTCMonth() ||
    (reference.getUTCMonth() === dateOfBirth.getUTCMonth() &&
      reference.getUTCDate() < dateOfBirth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

export interface DuesRuleInput {
  amountCents: number;
  proRata: boolean;
  ageDiscounts: AgeDiscount[];
  ageReferenceDate?: string | null | undefined;
}

export interface DuesAmount {
  amountCents: number;
  listAmountCents: number;
  discount: 'age' | 'pro_rata' | 'both' | null;
  age: number | null;
  proRataFactor: number;
}

/** The date age-based discounts are measured on for a given period. */
export function ageReferenceFor(period: PeriodInfo, mmdd: string | null | undefined): Date {
  if (!mmdd) return period.start;
  const [m, d] = mmdd.split('-').map(Number) as [number, number];
  return utc(period.start.getUTCFullYear(), m - 1, d);
}

/**
 * Amount for one member in one period: the lowest matching age bracket (if the
 * member has a birth date), then optional pro-rata for a membership that began
 * inside the period (the start month counts in full).
 */
export function computeDuesAmount(
  rule: DuesRuleInput,
  period: PeriodInfo,
  member: { dateOfBirth: Date | null; membershipStartsAt?: Date | null },
): DuesAmount {
  let amount = rule.amountCents;
  let discount: DuesAmount['discount'] = null;
  let age: number | null = null;

  if (member.dateOfBirth && rule.ageDiscounts.length > 0) {
    age = ageOn(member.dateOfBirth, ageReferenceFor(period, rule.ageReferenceDate));
    const bracket = [...rule.ageDiscounts]
      .sort((a, b) => a.maxAge - b.maxAge)
      .find((candidate) => age! <= candidate.maxAge);
    if (bracket && bracket.amountCents !== amount) {
      amount = bracket.amountCents;
      discount = 'age';
    }
  }

  let proRataFactor = 1;
  const starts = member.membershipStartsAt;
  if (
    rule.proRata &&
    period.kind !== 'ONE_TIME' &&
    period.months > 1 &&
    starts &&
    starts > period.start
  ) {
    const monthsElapsed =
      (starts.getUTCFullYear() - period.start.getUTCFullYear()) * 12 +
      (starts.getUTCMonth() - period.start.getUTCMonth());
    const remaining = Math.max(0, period.months - monthsElapsed);
    proRataFactor = remaining / period.months;
    if (proRataFactor < 1) {
      amount = Math.round(amount * proRataFactor);
      discount = discount === 'age' ? 'both' : 'pro_rata';
    }
  }

  return { amountCents: amount, listAmountCents: rule.amountCents, discount, age, proRataFactor };
}
