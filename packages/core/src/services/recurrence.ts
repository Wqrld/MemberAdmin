/**
 * Minimal RFC 5545 recurrence expansion.
 *
 * Supports FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, BYDAY (weekly),
 * COUNT and UNTIL — which covers "every Tuesday at 20:00" and the handful of
 * other patterns an association actually schedules. Anything richer belongs in
 * a library; storing the rule as a standard RRULE string means adopting one
 * later needs no data migration.
 *
 * Expansion is wall-clock correct across DST: a weekly training at 20:00 stays
 * at 20:00 when the clocks change, which is what members expect and what naive
 * "add 7 * 24h" arithmetic gets wrong twice a year.
 */
export interface ParsedRrule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  byDay: number[];
  count: number | null;
  until: Date | null;
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function parseRrule(rrule: string): ParsedRrule {
  const parts = new Map<string, string>();
  for (const segment of rrule.replace(/^RRULE:/i, '').split(';')) {
    const [key, value] = segment.split('=');
    if (key && value) parts.set(key.toUpperCase(), value.toUpperCase());
  }

  const freq = parts.get('FREQ');
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') {
    throw new Error(`Unsupported RRULE frequency: ${freq ?? 'missing'}`);
  }

  const until = parts.get('UNTIL');
  return {
    freq,
    interval: Math.max(1, Number(parts.get('INTERVAL') ?? 1)),
    byDay: (parts.get('BYDAY') ?? '')
      .split(',')
      .map((day) => WEEKDAYS.indexOf(day.trim()))
      .filter((index) => index >= 0),
    count: parts.has('COUNT') ? Number(parts.get('COUNT')) : null,
    until: until ? parseIcsDate(until) : null,
  };
}

function parseIcsDate(value: string): Date {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(value);
  if (!match) return new Date(value);
  const [, y, m, d, h = '0', min = '0', s = '0'] = match;
  return new Date(Date.UTC(+y!, +m! - 1, +d!, +h, +min, +s));
}

/** Offset of a timezone at a given instant, in milliseconds. */
function timezoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);

  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(
    values.year!,
    values.month! - 1,
    values.day!,
    values.hour! % 24,
    values.minute!,
    values.second!,
  );
  return asUtc - instant.getTime();
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function toWallClock(instant: Date, timeZone: string): WallClock {
  const shifted = new Date(instant.getTime() + timezoneOffsetMs(instant, timeZone));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/**
 * Converts a wall-clock time in a zone to the UTC instant. Applied twice
 * because the offset depends on the instant we are trying to find — the second
 * pass settles DST boundaries.
 */
export function fromWallClock(wall: WallClock, timeZone: string): Date {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const firstOffset = timezoneOffsetMs(new Date(guess), timeZone);
  const candidate = new Date(guess - firstOffset);
  const secondOffset = timezoneOffsetMs(candidate, timeZone);
  return secondOffset === firstOffset ? candidate : new Date(guess - secondOffset);
}

export interface ExpandOptions {
  rrule: string;
  /** First occurrence. */
  start: Date;
  timezone: string;
  /** Stop generating past this instant. */
  horizon: Date;
  /** Skip occurrences at or before this instant (already materialised). */
  after?: Date | undefined;
  limit?: number;
}

export function expandOccurrences(options: ExpandOptions): Date[] {
  const rule = parseRrule(options.rrule);
  const limit = options.limit ?? 500;
  const wall = toWallClock(options.start, options.timezone);
  const occurrences: Date[] = [];

  let emitted = 0;
  let step = 0;

  while (occurrences.length < limit && step < 5_000) {
    const candidates = candidatesForStep(rule, wall, step);
    step += 1;

    for (const candidate of candidates) {
      const instant = fromWallClock(candidate, options.timezone);
      if (instant < options.start) continue;
      if (rule.until && instant > rule.until) return occurrences;
      if (instant > options.horizon) return occurrences;

      emitted += 1;
      if (rule.count !== null && emitted > rule.count) return occurrences;
      if (options.after && instant <= options.after) continue;

      occurrences.push(instant);
      if (occurrences.length >= limit) return occurrences;
    }
  }

  return occurrences;
}

function candidatesForStep(rule: ParsedRrule, base: WallClock, step: number): WallClock[] {
  const offset = step * rule.interval;

  switch (rule.freq) {
    case 'DAILY':
      return [shiftDays(base, offset)];
    case 'WEEKLY': {
      const weekStart = shiftDays(base, offset * 7);
      if (rule.byDay.length === 0) return [weekStart];
      // Anchor to the Sunday of that week, then pick the requested weekdays.
      const anchorDow = weekdayOf(weekStart);
      return rule.byDay
        .slice()
        .sort((a, b) => a - b)
        .map((dow) => shiftDays(weekStart, dow - anchorDow));
    }
    case 'MONTHLY':
      return [shiftMonths(base, offset)];
    case 'YEARLY':
      return [{ ...base, year: base.year + offset }];
  }
}

function shiftDays(wall: WallClock, days: number): WallClock {
  const shifted = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: wall.hour,
    minute: wall.minute,
  };
}

function shiftMonths(wall: WallClock, months: number): WallClock {
  const target = new Date(Date.UTC(wall.year, wall.month - 1 + months, 1));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth() + 1;
  // Clamp: "the 31st, monthly" lands on the last day of shorter months.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    year,
    month,
    day: Math.min(wall.day, daysInMonth),
    hour: wall.hour,
    minute: wall.minute,
  };
}

function weekdayOf(wall: WallClock): number {
  return new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
}
