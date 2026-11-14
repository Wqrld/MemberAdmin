import { describe, expect, it } from 'vitest';
import {
  expandOccurrences,
  fromWallClock,
  parseRrule,
  toWallClock,
} from '../src/services/recurrence';

const AMS = 'Europe/Amsterdam';

describe('parseRrule', () => {
  it('reads frequency, interval and weekdays', () => {
    const rule = parseRrule('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH');
    expect(rule.freq).toBe('WEEKLY');
    expect(rule.interval).toBe(2);
    expect(rule.byDay).toEqual([2, 4]);
  });

  it('rejects a frequency we cannot expand rather than guessing', () => {
    expect(() => parseRrule('FREQ=SECONDLY')).toThrow(/Unsupported/);
  });
});

describe('wall-clock conversion', () => {
  it('round-trips across the spring DST boundary', () => {
    // 2026-03-29 is the day the Netherlands moves to CEST.
    const before = fromWallClock({ year: 2026, month: 3, day: 28, hour: 20, minute: 0 }, AMS);
    const after = fromWallClock({ year: 2026, month: 3, day: 30, hour: 20, minute: 0 }, AMS);

    expect(toWallClock(before, AMS).hour).toBe(20);
    expect(toWallClock(after, AMS).hour).toBe(20);
    // Same wall-clock time, one hour less elapsed: proof the offset moved.
    expect(after.getTime() - before.getTime()).toBe(2 * 86_400_000 - 3_600_000);
  });
});

describe('expandOccurrences', () => {
  const start = fromWallClock({ year: 2026, month: 1, day: 6, hour: 20, minute: 0 }, AMS);

  it('keeps a weekly training at the same local time through a DST change', () => {
    const occurrences = expandOccurrences({
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      start,
      timezone: AMS,
      horizon: new Date('2026-05-01T00:00:00Z'),
    });

    expect(occurrences.length).toBeGreaterThan(12);
    for (const occurrence of occurrences) {
      const wall = toWallClock(occurrence, AMS);
      expect(wall.hour).toBe(20);
      expect(wall.minute).toBe(0);
      expect(occurrence.getUTCDay()).toBe(2);
    }
    // The UTC hour must shift when the clocks do — otherwise we would be an
    // hour out for half the season.
    const utcHours = new Set(occurrences.map((o) => o.getUTCHours()));
    expect(utcHours).toEqual(new Set([18, 19]));
  });

  it('honours COUNT', () => {
    const occurrences = expandOccurrences({
      rrule: 'FREQ=WEEKLY;BYDAY=TU;COUNT=3',
      start,
      timezone: AMS,
      horizon: new Date('2027-01-01T00:00:00Z'),
    });
    expect(occurrences).toHaveLength(3);
  });

  it('honours UNTIL', () => {
    const occurrences = expandOccurrences({
      rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20260127T000000Z',
      start,
      timezone: AMS,
      horizon: new Date('2027-01-01T00:00:00Z'),
    });
    expect(occurrences).toHaveLength(3);
    expect(occurrences.at(-1)!.toISOString()).toContain('2026-01-20');
  });

  it('skips what has already been materialised', () => {
    const all = expandOccurrences({
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      start,
      timezone: AMS,
      horizon: new Date('2026-02-15T00:00:00Z'),
    });
    const remaining = expandOccurrences({
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      start,
      timezone: AMS,
      horizon: new Date('2026-02-15T00:00:00Z'),
      after: all[1],
    });
    expect(remaining).toEqual(all.slice(2));
  });

  it('expands several weekdays per week in chronological order', () => {
    const occurrences = expandOccurrences({
      rrule: 'FREQ=WEEKLY;BYDAY=TU,TH',
      start,
      timezone: AMS,
      horizon: new Date('2026-02-01T00:00:00Z'),
    });
    const days = occurrences.map((o) => o.getUTCDay());
    expect(new Set(days)).toEqual(new Set([2, 4]));
    for (let i = 1; i < occurrences.length; i += 1) {
      expect(occurrences[i]!.getTime()).toBeGreaterThan(occurrences[i - 1]!.getTime());
    }
  });

  it('clamps a monthly rule to the last day of shorter months', () => {
    const occurrences = expandOccurrences({
      rrule: 'FREQ=MONTHLY',
      start: fromWallClock({ year: 2026, month: 1, day: 31, hour: 12, minute: 0 }, AMS),
      timezone: AMS,
      horizon: new Date('2026-04-01T00:00:00Z'),
    });
    const days = occurrences.map((o) => toWallClock(o, AMS).day);
    expect(days).toEqual([31, 28, 31]);
  });
});
