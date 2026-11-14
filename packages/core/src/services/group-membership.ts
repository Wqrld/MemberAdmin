import type { Prisma } from '@memberadmin/database';

/**
 * Where-clause for a group membership that is in force right now: started, and
 * not (yet) ended. Ended rows are kept as history.
 */
export function currentGroupMembership(now = new Date()): Prisma.MemberGroupMembershipWhereInput {
  return {
    startedAt: { lte: now },
    OR: [{ endedAt: null }, { endedAt: { gt: now } }],
  };
}
