import { PERMISSIONS, type AttentionCounts } from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { can } from '../authz';
import type { ServiceContext } from '../context';
import { countPendingExpenseClaims } from './expense-service';
import { isModuleEnabled } from './module-service';

/**
 * Counters for the admin "needs attention" panel. A counter is computed (and
 * returned) only when the caller holds the permission to act on that queue, so
 * the response never leaks that, say, bank lines are unmatched to a trainer.
 */
export async function getAttentionCounts(ctx: ServiceContext): Promise<AttentionCounts> {
  const db = forTenant(ctx.tenant.id);
  const tasks: Array<[keyof Omit<AttentionCounts, 'total'>, Promise<number>]> = [];

  if (can(ctx.actor, PERMISSIONS.MEMBERS_APPROVE)) {
    tasks.push(
      [
        'pendingApplications',
        db.member.count({ where: { status: 'PENDING_APPROVAL', deletedAt: null } }),
      ],
      ['pendingResignations', db.resignationRequest.count({ where: { status: 'PENDING' } })],
      [
        'autoDeactivated',
        db.member.count({
          where: { status: 'INACTIVE', unpaidExpiredAt: { not: null }, deletedAt: null },
        }),
      ],
    );
  }
  if (can(ctx.actor, PERMISSIONS.PAYMENTS_READ)) {
    tasks.push([
      'overdueInvoices',
      db.invoice.count({
        where: { status: { in: ['OPEN', 'PARTIALLY_PAID'] }, dueAt: { lt: new Date() } },
      }),
    ]);
  }
  if (can(ctx.actor, PERMISSIONS.PAYMENTS_MANAGE)) {
    tasks.push(
      ['unmatchedBankLines', db.bankLine.count({ where: { status: 'UNMATCHED' } })],
      [
        'openCollections',
        db.collectionBatch.count({ where: { status: { in: ['CREATED', 'SUBMITTED'] } } }),
      ],
    );
  }
  if (
    can(ctx.actor, PERMISSIONS.EXPENSES_MANAGE) &&
    (await isModuleEnabled(ctx.tenant, 'expenses'))
  ) {
    tasks.push(['pendingExpenseClaims', countPendingExpenseClaims(ctx.tenant.id)]);
  }
  if (can(ctx.actor, PERMISSIONS.ACTIVITIES_PUBLISH)) {
    tasks.push(['draftActivities', db.activity.count({ where: { status: 'DRAFT' } })]);
  }

  const values = await Promise.all(tasks.map(([, p]) => p));
  const counts: AttentionCounts = { total: values.reduce((a, b) => a + b, 0) };
  tasks.forEach(([key], i) => {
    counts[key] = values[i]!;
  });
  return counts;
}
