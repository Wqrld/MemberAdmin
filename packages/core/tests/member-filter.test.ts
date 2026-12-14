import { describe, expect, it } from 'vitest';
import { memberFilterSchema, filterQueryParamSchema } from '@memberadmin/contracts';

describe('member filter language (schema)', () => {
  it('accepts nested and/or/not with typed leaves', () => {
    const parsed = memberFilterSchema.safeParse({
      and: [
        { field: 'status', op: 'in', value: ['ACTIVE'] },
        {
          or: [
            { field: 'city', op: 'eq', value: 'Utrecht' },
            { field: 'joinedAt', op: 'between', value: ['2020-01-01', '2020-12-31'] },
          ],
        },
        { not: { field: 'overdue', op: 'eq', value: true } },
        { field: 'custom.shirt_size', op: 'in', value: ['M', 'L'] },
        { field: 'consent', op: 'given', value: 'NEWSLETTER' },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown fields, bad operator/value pairs and bad enum values', () => {
    expect(memberFilterSchema.safeParse({ field: 'password', op: 'eq', value: 'x' }).success).toBe(
      false,
    );
    expect(
      memberFilterSchema.safeParse({ field: 'status', op: 'in', value: ['NOPE'] }).success,
    ).toBe(false);
    expect(
      memberFilterSchema.safeParse({ field: 'city', op: 'in', value: 'Utrecht' }).success,
    ).toBe(false);
    expect(
      memberFilterSchema.safeParse({ field: 'joinedAt', op: 'between', value: '2020-01-01' })
        .success,
    ).toBe(false);
    expect(memberFilterSchema.safeParse({ field: 'city', op: 'eq' }).success).toBe(false);
    expect(memberFilterSchema.safeParse({ and: [], extra: 1 }).success).toBe(false);
  });

  it('limits nesting depth', () => {
    let node: unknown = { field: 'city', op: 'eq', value: 'x' };
    for (let i = 0; i < 8; i++) node = { not: node };
    expect(memberFilterSchema.safeParse(node).success).toBe(false);
  });

  it('parses the url-encoded query form', () => {
    const ok = filterQueryParamSchema.safeParse(
      JSON.stringify({ field: 'q', op: 'contains', value: 'jan' }),
    );
    expect(ok.success).toBe(true);
    expect(filterQueryParamSchema.safeParse('{bad').success).toBe(false);
  });
});
