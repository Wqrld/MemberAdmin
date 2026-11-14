import { describe, expect, it } from 'vitest';
import { audienceWhere } from '../src/services/campaign-service';

describe('campaign audience resolution', () => {
  it('always excludes blocked and rejected members', () => {
    const where = audienceWhere({});
    expect(where.status).toEqual({ notIn: ['BLOCKED', 'REJECTED'] });
  });

  it('an explicit member allow-list overrides every other filter', () => {
    const where = audienceWhere({
      memberIds: ['11111111-1111-1111-1111-111111111111'],
      statuses: ['ACTIVE'],
      groupIds: ['22222222-2222-2222-2222-222222222222'],
    });
    expect(where.id).toEqual({ in: ['11111111-1111-1111-1111-111111111111'] });
    expect(where.groupMemberships).toBeUndefined();
  });

  it('combines status, group and committee filters when no allow-list is given', () => {
    const where = audienceWhere({
      statuses: ['ACTIVE', 'ALUMNUS'],
      groupIds: ['22222222-2222-2222-2222-222222222222'],
      committeeIds: ['33333333-3333-3333-3333-333333333333'],
    });
    expect(where.status).toEqual({ in: ['ACTIVE', 'ALUMNUS'] });
    expect(where.groupMemberships).toMatchObject({
      some: { groupId: { in: ['22222222-2222-2222-2222-222222222222'] } },
    });
    expect(where.committeeMemberships).toEqual({
      some: { committeeId: { in: ['33333333-3333-3333-3333-333333333333'] }, endedAt: null },
    });
  });
});
