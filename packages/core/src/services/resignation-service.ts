import {
  PERMISSIONS,
  type CreateResignationInput,
  type Page,
  type ResignationDecisionInput,
  type ResignationListQuery,
  type ResignationStatus,
  type ResignationView,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  systemClient,
  withTenantTransaction,
  type UnitOfWork,
} from '@memberadmin/database';
import { assertPermission, isSelf } from '../authz';
import { actorId, systemContext, type ServiceContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { logger } from '../observability/logger';
import { recordAudit } from './audit-service';
import { queueEmail } from './mailer';
import { applyStatusChange } from './member-service';
import { queueFinalTab } from './tab-service';

const select = {
  id: true,
  memberId: true,
  status: true,
  desiredEndDate: true,
  reason: true,
  effectiveAt: true,
  decidedById: true,
  decidedAt: true,
  decisionNote: true,
  appliedAt: true,
  createdAt: true,
  member: { select: { firstName: true, namePrefix: true, lastName: true } },
} satisfies Prisma.ResignationRequestSelect;

type Row = Prisma.ResignationRequestGetPayload<{ select: typeof select }>;

const day = (d: Date) => d.toISOString().slice(0, 10);

function toView(row: Row): ResignationView {
  const { firstName, namePrefix, lastName } = row.member;
  return {
    id: row.id,
    memberId: row.memberId,
    memberName: [firstName, namePrefix, lastName].filter(Boolean).join(' '),
    status: row.status as ResignationStatus,
    desiredEndDate: day(row.desiredEndDate),
    reason: row.reason,
    effectiveAt: row.effectiveAt ? day(row.effectiveAt) : null,
    decidedById: row.decidedById,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionNote: row.decisionNote,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function assertOwn(ctx: ServiceContext, memberId: string): void {
  if (!isSelf(ctx.actor, memberId)) {
    throw new ForbiddenError('Only the member can submit or withdraw a resignation');
  }
}

export async function requestResignation(
  ctx: ServiceContext,
  memberId: string,
  input: CreateResignationInput,
): Promise<ResignationView> {
  assertOwn(ctx, memberId);
  const today = new Date(new Date().toISOString().slice(0, 10));
  if (input.desiredEndDate < today) {
    throw new ValidationError('The end date cannot be in the past', [
      { path: 'desiredEndDate', message: 'Choose today or a later date' },
    ]);
  }

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true, status: true, email: true, firstName: true },
    });
    if (!member) throw new NotFoundError('Member');
    if (member.status !== 'ACTIVE' && member.status !== 'INACTIVE') {
      throw new ConflictError('resignation.not_a_member', 'Only current members can resign');
    }
    const open = await uow.tx.resignationRequest.findFirst({
      where: { memberId, status: { in: ['PENDING', 'APPROVED'] } },
      select: { id: true },
    });
    if (open) {
      throw new ConflictError(
        'resignation.already_requested',
        'A resignation is already in progress',
      );
    }

    const row = await uow.tx.resignationRequest.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId,
        desiredEndDate: input.desiredEndDate,
        reason: input.reason ?? null,
      },
      select,
    });
    uow.publish({
      type: 'resignation.requested',
      payload: { resignationId: row.id, memberId, desiredEndDate: day(row.desiredEndDate) },
    });
    await recordAudit(uow, ctx, {
      action: 'resignation.requested',
      entityType: 'ResignationRequest',
      entityId: row.id,
      after: { memberId, desiredEndDate: day(row.desiredEndDate) },
    });
    await queueEmail(uow, ctx, {
      template: 'member.resignation-received',
      toEmail: member.email,
      memberId,
      vars: { firstName: member.firstName, endDate: day(row.desiredEndDate) },
    });
    return toView(row);
  });
}

/** The member's most recent request, or null. */
export async function getOwnResignation(
  ctx: ServiceContext,
  memberId: string,
): Promise<ResignationView | null> {
  assertOwn(ctx, memberId);
  const row = await forTenant(ctx.tenant.id).resignationRequest.findFirst({
    where: { memberId },
    select,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return row ? toView(row) : null;
}

export async function withdrawOwnResignation(
  ctx: ServiceContext,
  memberId: string,
): Promise<ResignationView> {
  assertOwn(ctx, memberId);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const pending = await uow.tx.resignationRequest.findFirst({
      where: { memberId, status: 'PENDING' },
      select: { id: true },
    });
    if (!pending) throw new NotFoundError('Pending resignation request');
    const row = await uow.tx.resignationRequest.update({
      where: { id: pending.id },
      data: { status: 'WITHDRAWN' },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'resignation.withdrawn',
      entityType: 'ResignationRequest',
      entityId: row.id,
    });
    return toView(row);
  });
}

export async function listResignations(
  ctx: ServiceContext,
  query: ResignationListQuery,
): Promise<Page<ResignationView>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  const items = await forTenant(ctx.tenant.id).resignationRequest.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.memberId ? { memberId: query.memberId } : {}),
    },
    select,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page.map(toView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function decideResignation(
  ctx: ServiceContext,
  id: string,
  input: ResignationDecisionInput,
): Promise<ResignationView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const request = await uow.tx.resignationRequest.findUnique({
      where: { id },
      select: { id: true, status: true, memberId: true, desiredEndDate: true },
    });
    if (!request) throw new NotFoundError('Resignation request');
    if (request.status !== 'PENDING') {
      throw new ConflictError('resignation.not_pending', 'This request was already decided');
    }
    const member = await uow.tx.member.findFirstOrThrow({
      where: { id: request.memberId },
      select: { email: true, firstName: true },
    });

    const approved = input.decision === 'APPROVED';
    const effectiveAt = approved ? (input.effectiveAt ?? request.desiredEndDate) : null;
    await uow.tx.resignationRequest.update({
      where: { id },
      data: {
        status: approved ? 'APPROVED' : 'REJECTED',
        effectiveAt,
        decidedById: actorId(ctx.actor),
        decidedAt: new Date(),
        decisionNote: input.note ?? null,
      },
    });

    // Due now: apply straight away. Future dates wait for the daily job.
    if (approved && effectiveAt! <= new Date()) await applyResignation(uow, ctx, id);

    uow.publish({
      type: 'resignation.decided',
      payload: {
        resignationId: id,
        memberId: request.memberId,
        decision: input.decision,
        effectiveAt: effectiveAt ? day(effectiveAt) : null,
      },
    });
    await recordAudit(uow, ctx, {
      action: approved ? 'resignation.approved' : 'resignation.rejected',
      entityType: 'ResignationRequest',
      entityId: id,
      after: { memberId: request.memberId, effectiveAt: effectiveAt ? day(effectiveAt) : null },
    });
    await queueEmail(uow, ctx, {
      template: 'member.resignation-decided',
      toEmail: member.email,
      memberId: request.memberId,
      vars: {
        firstName: member.firstName,
        approved,
        endDate: effectiveAt ? day(effectiveAt) : '',
        note: input.note ?? '',
      },
    });
    return toView(await uow.tx.resignationRequest.findUniqueOrThrow({ where: { id }, select }));
  });
}

/**
 * Applies an approved resignation: the member becomes an alumnus as of the
 * effective date (recorded in the status history) and live memberships end.
 * Open charges are deliberately left alone; they remain payable.
 */
async function applyResignation(uow: UnitOfWork, ctx: ServiceContext, id: string): Promise<void> {
  const request = await uow.tx.resignationRequest.findUniqueOrThrow({
    where: { id },
    select: { memberId: true, effectiveAt: true, status: true },
  });
  const effectiveAt = request.effectiveAt ?? new Date();
  const member = await uow.tx.member.findFirst({
    where: { id: request.memberId, deletedAt: null },
    select: { id: true, status: true, leftAt: true, joinedAt: true },
  });
  if (member && (member.status === 'ACTIVE' || member.status === 'INACTIVE')) {
    await applyStatusChange(uow, ctx, member, 'ALUMNUS', {
      reason: 'Resignation',
      effectiveAt,
    });
    await uow.tx.member.update({ where: { id: member.id }, data: { leftAt: effectiveAt } });
  }
  const cancelling = await uow.tx.membership.findMany({
    where: { memberId: request.memberId, status: { in: ['ACTIVE', 'PENDING', 'PAST_DUE'] } },
    select: { id: true, tierId: true },
  });
  for (const m of cancelling) {
    uow.publish({
      type: 'membership.cancelled',
      payload: {
        membershipId: m.id,
        memberId: request.memberId,
        tierId: m.tierId,
        reason: 'resignation',
      },
    });
  }
  await uow.tx.membership.updateMany({
    where: {
      memberId: request.memberId,
      status: { in: ['ACTIVE', 'PENDING', 'PAST_DUE'] },
    },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancellationReason: 'Resignation',
      endsAt: effectiveAt,
    },
  });
  await uow.tx.resignationRequest.update({
    where: { id },
    data: { status: 'APPLIED', appliedAt: new Date() },
  });
  // What the member still owes on the activity tab is billed now, not at the next scheduled run.
  uow.afterCommit(() => queueFinalTab(ctx.tenant, request.memberId));
}

/** Daily job: applies approved resignations whose effective date has arrived. */
export async function applyDueResignations(): Promise<number> {
  const due = await systemClient().resignationRequest.findMany({
    where: { status: 'APPROVED', effectiveAt: { lte: new Date() } },
    select: { id: true, tenantId: true },
    take: 500,
  });
  let applied = 0;
  for (const { id, tenantId } of due) {
    try {
      const tenant = await systemClient().tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: {
          id: true,
          slug: true,
          name: true,
          timezone: true,
          locale: true,
          currency: true,
          requiresApproval: true,
        },
      });
      const ctx = systemContext(tenant, `resignation:${id}`);
      await withTenantTransaction(tenantId, async (uow) => {
        await applyResignation(uow, ctx, id);
        await recordAudit(uow, ctx, {
          action: 'resignation.applied',
          entityType: 'ResignationRequest',
          entityId: id,
        });
      });
      applied++;
    } catch (error) {
      logger.error({ err: error, resignationId: id }, 'applying resignation failed');
    }
  }
  return applied;
}
