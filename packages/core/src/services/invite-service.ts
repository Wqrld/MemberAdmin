import {
  PERMISSIONS,
  type AcceptInviteInput,
  type CreateHandoverInput,
  type CreateInviteInput,
  type HandoverView,
  type InviteListQuery,
  type InvitePreview,
  type InviteStatus,
  type InviteView,
  type Page,
  type Permission,
} from '@memberadmin/contracts';
import {
  forTenant,
  systemClient,
  withTenantTransaction,
  type UnitOfWork,
} from '@memberadmin/database';
import { actorPermissions, systemContext, type ServiceContext } from '../context';
import { assertPermission } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../errors';
import { generateToken, hashToken } from '../security/crypto';
import { recordAudit } from './audit-service';
import { createSession, displayName, refreshSessionCache, type RequestMeta } from './auth-service';
import { queueEmail } from './mailer';
import { assignDefaultRole, recordStatusChange } from './member-service';
import { isPrivacyModeOn } from './privacy-service';

type InviteRow = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  roleIds: string[];
  handoverId: string | null;
  invitedById: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

function statusOf(row: Pick<InviteRow, 'acceptedAt' | 'revokedAt' | 'expiresAt'>): InviteStatus {
  if (row.revokedAt) return 'REVOKED';
  if (row.acceptedAt) return 'ACCEPTED';
  return row.expiresAt < new Date() ? 'EXPIRED' : 'PENDING';
}

function toView(
  row: InviteRow,
  roleNames: Map<string, string>,
  memberNames: Map<string, string> = new Map(),
): InviteView {
  return {
    id: row.id,
    email: row.email,
    firstName: row.firstName,
    lastName: row.lastName,
    roleIds: row.roleIds,
    roleNames: row.roleIds.map((id) => roleNames.get(id) ?? id),
    status: statusOf(row),
    handoverId: row.handoverId,
    invitedById: row.invitedById,
    invitedByName: row.invitedById ? (memberNames.get(row.invitedById) ?? null) : null,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function memberNameMap(tenantId: string, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const members = await forTenant(tenantId).member.findMany({
    where: { id: { in: unique } },
    select: { id: true, firstName: true, preferredName: true, namePrefix: true, lastName: true },
  });
  return new Map(members.map((m) => [m.id, displayName(m)]));
}

async function roleNameMap(tenantId: string): Promise<Map<string, string>> {
  const roles = await forTenant(tenantId).role.findMany({ select: { id: true, name: true } });
  return new Map(roles.map((r) => [r.id, r.name]));
}

/**
 * Nobody can hand out more than they hold: the roles offered must be covered by
 * the inviter's own permissions (the system actor is exempt).
 */
async function assertCanGrant(
  uow: UnitOfWork,
  ctx: ServiceContext,
  roleIds: string[],
): Promise<void> {
  const roles = await uow.tx.role.findMany({
    where: { id: { in: roleIds } },
    select: { id: true, permissions: true },
  });
  if (roles.length !== new Set(roleIds).size) {
    throw new ValidationError('One or more roles do not exist', [
      { path: 'roleIds', message: 'not_found' },
    ]);
  }
  if (ctx.actor.type === 'SYSTEM') return;
  const mine = new Set<Permission>(actorPermissions(ctx.actor));
  for (const role of roles) {
    if (role.permissions.some((p) => !mine.has(p as Permission))) {
      throw new ForbiddenError(
        'You cannot invite someone to a role with more permissions than your own',
        'role_escalation',
      );
    }
  }
}

async function createInviteInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: {
    email: string;
    firstName?: string | undefined;
    lastName?: string | undefined;
    roleIds: string[];
    expiresInDays: number;
    handoverId?: string | undefined;
  },
): Promise<InviteRow> {
  await assertCanGrant(uow, ctx, input.roleIds);
  const email = input.email.toLowerCase();

  // A new invitation replaces an older open one for the same address.
  await uow.tx.invite.updateMany({
    where: { email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  const token = generateToken();
  const invite = await uow.tx.invite.create({
    data: {
      tenantId: ctx.tenant.id,
      email,
      firstName: input.firstName ?? null,
      lastName: input.lastName ?? null,
      roleIds: input.roleIds,
      tokenHash: hashToken(token),
      invitedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      handoverId: input.handoverId ?? null,
      expiresAt: new Date(Date.now() + input.expiresInDays * 86_400_000),
    },
  });

  const roles = await uow.tx.role.findMany({
    where: { id: { in: input.roleIds } },
    select: { name: true },
  });
  const member = await uow.tx.member.findUnique({
    where: { tenantId_email: { tenantId: ctx.tenant.id, email } },
    select: { id: true, firstName: true },
  });
  await queueEmail(uow, ctx, {
    template: 'invite.created',
    toEmail: email,
    memberId: member?.id ?? null,
    vars: {
      firstName: member?.firstName ?? input.firstName ?? '',
      // Privacy mode: no member names in mail; the board speaks as the board.
      inviterName: (await isPrivacyModeOn(ctx.tenant.id))
        ? ctx.tenant.locale.toLowerCase().startsWith('nl')
          ? 'het bestuur'
          : 'the board'
        : ctx.actor.label,
      roleNames: roles.map((r) => r.name).join(', '),
      expiresInDays: input.expiresInDays,
      url: tenantUrl(loadEnv(), ctx.tenant, `/invite/accept?token=${token}`),
    },
  });
  await recordAudit(uow, ctx, {
    action: 'invite.created',
    entityType: 'Invite',
    entityId: invite.id,
    after: { email, roleIds: input.roleIds, handoverId: input.handoverId ?? null },
  });
  return invite;
}

export async function createInvite(
  ctx: ServiceContext,
  input: CreateInviteInput,
): Promise<InviteView> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  const row = await withTenantTransaction(ctx.tenant.id, (uow) =>
    createInviteInTx(uow, ctx, input),
  );
  return toView(
    row,
    await roleNameMap(ctx.tenant.id),
    await memberNameMap(ctx.tenant.id, [row.invitedById ?? '']),
  );
}

export async function listInvites(
  ctx: ServiceContext,
  query: InviteListQuery,
): Promise<Page<InviteView>> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  const now = new Date();
  const statusWhere =
    query.status === 'PENDING'
      ? { acceptedAt: null, revokedAt: null, expiresAt: { gte: now } }
      : query.status === 'EXPIRED'
        ? { acceptedAt: null, revokedAt: null, expiresAt: { lt: now } }
        : query.status === 'ACCEPTED'
          ? { acceptedAt: { not: null }, revokedAt: null }
          : query.status === 'REVOKED'
            ? { revokedAt: { not: null } }
            : {};
  const items = await forTenant(ctx.tenant.id).invite.findMany({
    where: statusWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  const names = await roleNameMap(ctx.tenant.id);
  const people = await memberNameMap(
    ctx.tenant.id,
    page.flatMap((r) => (r.invitedById ? [r.invitedById] : [])),
  );
  return {
    items: page.map((r) => toView(r, names, people)),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function revokeInvite(ctx: ServiceContext, inviteId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invite = await uow.tx.invite.findUnique({ where: { id: inviteId } });
    if (!invite) throw new NotFoundError('Invite');
    if (invite.acceptedAt)
      throw new ConflictError('invite.accepted', 'This invitation was already accepted');
    if (invite.revokedAt) return;
    await uow.tx.invite.update({ where: { id: inviteId }, data: { revokedAt: new Date() } });
    await recordAudit(uow, ctx, {
      action: 'invite.revoked',
      entityType: 'Invite',
      entityId: inviteId,
      after: { email: invite.email },
    });
  });
}

// --- public: preview + accept --------------------------------------------------

async function findOpenInvite(uow: UnitOfWork, token: string) {
  const invite = await uow.tx.invite.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!invite || invite.revokedAt || invite.acceptedAt || invite.expiresAt < new Date()) {
    throw new UnauthorizedError('This invitation is no longer valid', 'invalid_token');
  }
  return invite;
}

export async function getInvitePreview(ctx: ServiceContext, token: string): Promise<InvitePreview> {
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invite = await findOpenInvite(uow, token);
    const [roles, member] = await Promise.all([
      uow.tx.role.findMany({ where: { id: { in: invite.roleIds } }, select: { name: true } }),
      uow.tx.member.findUnique({
        where: { tenantId_email: { tenantId: ctx.tenant.id, email: invite.email } },
        select: { id: true },
      }),
    ]);
    return {
      associationName: ctx.tenant.name,
      email: invite.email,
      firstName: invite.firstName,
      lastName: invite.lastName,
      roleNames: roles.map((r) => r.name),
      expiresAt: invite.expiresAt.toISOString(),
      existingMember: !!member,
    };
  });
}

/**
 * Accepting proves control of the mailbox the token was sent to (same trust as
 * a magic link), so it creates or links the member, grants the roles, and
 * signs the person in. A member with two-factor still gets a half-open session.
 */
export async function acceptInvite(
  ctx: ServiceContext,
  input: AcceptInviteInput,
  meta: RequestMeta = {},
): Promise<{ sessionToken: string; memberId: string }> {
  const result = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const invite = await findOpenInvite(uow, input.token);

    let member = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: invite.email } },
      select: { id: true, status: true, deletedAt: true, emailVerifiedAt: true },
    });
    let created = false;
    if (member) {
      if (member.deletedAt)
        throw new UnauthorizedError('This account no longer exists', 'account_removed');
      if (member.status === 'BLOCKED' || member.status === 'REJECTED') {
        throw new ForbiddenError('This account cannot be used', 'account_blocked');
      }
    } else {
      const firstName = input.firstName ?? invite.firstName;
      const lastName = input.lastName ?? invite.lastName;
      if (!firstName || !lastName) {
        throw new ValidationError('Your first and last name are needed to create your account', [
          { path: 'firstName', message: 'required' },
          { path: 'lastName', message: 'required' },
        ]);
      }
      member = await uow.tx.member.create({
        data: {
          tenantId: ctx.tenant.id,
          email: invite.email,
          firstName,
          lastName,
          status: 'ACTIVE',
          joinedAt: new Date(),
          emailVerifiedAt: new Date(),
        },
        select: { id: true, status: true, deletedAt: true, emailVerifiedAt: true },
      });
      created = true;
      await uow.tx.notificationPreference.create({
        data: { memberId: member.id, tenantId: ctx.tenant.id },
      });
      await recordStatusChange(uow, ctx, {
        memberId: member.id,
        from: null,
        to: 'ACTIVE',
        reason: 'Accepted invitation',
      });
      await assignDefaultRole(uow, ctx, member.id);
    }
    if (!member.emailVerifiedAt) {
      await uow.tx.member.update({
        where: { id: member.id },
        data: { emailVerifiedAt: new Date() },
      });
    }

    for (const roleId of invite.roleIds) {
      await uow.tx.memberRole.upsert({
        where: {
          tenantId_memberId_roleId: { tenantId: ctx.tenant.id, memberId: member.id, roleId },
        },
        create: {
          tenantId: ctx.tenant.id,
          memberId: member.id,
          roleId,
          grantedBy: invite.invitedById,
        },
        update: { expiresAt: null },
      });
    }
    await uow.tx.invite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date(), acceptedMemberId: member.id },
    });
    await recordAudit(uow, ctx, {
      action: 'invite.accepted',
      entityType: 'Invite',
      entityId: invite.id,
      after: { memberId: member.id, roleIds: invite.roleIds, createdMember: created },
    });

    if (invite.handoverId) await maybeCompleteHandover(uow, ctx, invite.handoverId);

    const sessionToken = await createSession(uow, ctx, member.id, meta);
    return { sessionToken, memberId: member.id };
  });
  await refreshSessionCache(ctx, result.memberId);
  return result;
}

// --- handover -------------------------------------------------------------------

async function loadHandoverView(tenantId: string, handoverId: string): Promise<HandoverView> {
  const db = forTenant(tenantId);
  const handover = await db.handover.findUnique({
    where: { id: handoverId },
    include: { invites: { orderBy: { createdAt: 'asc' } } },
  });
  if (!handover) throw new NotFoundError('Handover');
  const names = await roleNameMap(tenantId);
  const people = await memberNameMap(tenantId, [
    ...handover.outgoingMemberIds,
    ...handover.invites.flatMap((i) => (i.invitedById ? [i.invitedById] : [])),
  ]);
  return {
    id: handover.id,
    mode: handover.mode,
    status: handover.status,
    effectiveAt: handover.effectiveAt?.toISOString() ?? null,
    note: handover.note,
    outgoingMemberIds: handover.outgoingMemberIds,
    outgoingMembers: handover.outgoingMemberIds.map((id) => ({
      id,
      displayName: people.get(id) ?? null,
    })),
    outgoingRoleIds: handover.outgoingRoleIds,
    invites: handover.invites.map((i) => toView(i, names, people)),
    createdAt: handover.createdAt.toISOString(),
    completedAt: handover.completedAt?.toISOString() ?? null,
  };
}

/** Would anyone still be able to manage roles after this handover? */
async function assertNoLockout(uow: UnitOfWork, input: CreateHandoverInput): Promise<void> {
  const managing = await uow.tx.role.findMany({
    where: { permissions: { has: PERMISSIONS.ROLES_MANAGE } },
    select: { id: true },
  });
  const managingIds = new Set(managing.map((r) => r.id));
  const incomingManages =
    input.mode !== 'IMMEDIATE' &&
    input.incoming.some((i) => i.roleIds.some((r) => managingIds.has(r)));
  if (incomingManages) return;
  const remaining = await uow.tx.memberRole.findMany({
    where: {
      roleId: { in: [...managingIds] },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      member: { deletedAt: null, status: { not: 'BLOCKED' } },
    },
    select: { memberId: true, roleId: true },
  });
  const out = new Set(input.outgoing.memberIds);
  const outRoles = new Set(input.outgoing.roleIds);
  if (!remaining.some((r) => !(out.has(r.memberId) && outRoles.has(r.roleId)))) {
    throw new ConflictError(
      'handover.would_lock_out',
      'This handover would leave nobody who can manage roles; use ON_ACCEPTANCE or AT_DATE, or keep one current role holder',
    );
  }
}

/**
 * Board handover in one call: invite the incoming board, then take the
 * outgoing roles away (now, once everyone invited has accepted, or at a date).
 * See docs/email-board-trust.md.
 */
export async function createHandover(
  ctx: ServiceContext,
  input: CreateHandoverInput,
): Promise<HandoverView> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);

  const handoverId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await assertCanGrant(uow, ctx, [
      ...new Set([...input.outgoing.roleIds, ...input.incoming.flatMap((i) => i.roleIds)]),
    ]);
    const outgoing = await uow.tx.member.count({ where: { id: { in: input.outgoing.memberIds } } });
    if (outgoing !== new Set(input.outgoing.memberIds).size) {
      throw new ValidationError('One or more outgoing members do not exist', [
        { path: 'outgoing.memberIds', message: 'not_found' },
      ]);
    }
    await assertNoLockout(uow, input);

    const immediate =
      input.mode === 'IMMEDIATE' || (input.mode === 'AT_DATE' && input.effectiveAt! <= new Date());
    const handover = await uow.tx.handover.create({
      data: {
        tenantId: ctx.tenant.id,
        mode: input.mode,
        effectiveAt: input.effectiveAt ?? null,
        outgoingMemberIds: input.outgoing.memberIds,
        outgoingRoleIds: input.outgoing.roleIds,
        note: input.note ?? null,
        createdById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    for (const person of input.incoming) {
      await createInviteInTx(uow, ctx, {
        ...person,
        expiresInDays: input.expiresInDays,
        handoverId: handover.id,
      });
    }
    if (immediate) {
      await completeHandover(uow, ctx, handover.id);
    } else if (input.mode === 'AT_DATE') {
      // Grants expire by themselves at the date; the sweep marks the handover done.
      await uow.tx.memberRole.updateMany({
        where: {
          memberId: { in: input.outgoing.memberIds },
          roleId: { in: input.outgoing.roleIds },
        },
        data: { expiresAt: input.effectiveAt! },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'handover.created',
      entityType: 'Handover',
      entityId: handover.id,
      after: {
        mode: input.mode,
        effectiveAt: input.effectiveAt ?? null,
        incoming: input.incoming.map((i) => i.email),
        outgoingMemberIds: input.outgoing.memberIds,
        outgoingRoleIds: input.outgoing.roleIds,
      },
    });
    return handover.id;
  });
  return loadHandoverView(ctx.tenant.id, handoverId);
}

async function completeHandover(
  uow: UnitOfWork,
  ctx: ServiceContext,
  handoverId: string,
): Promise<void> {
  const handover = await uow.tx.handover.findUnique({ where: { id: handoverId } });
  if (!handover || handover.status !== 'PENDING') return;
  await uow.tx.memberRole.deleteMany({
    where: {
      memberId: { in: handover.outgoingMemberIds },
      roleId: { in: handover.outgoingRoleIds },
    },
  });
  await uow.tx.handover.update({
    where: { id: handoverId },
    data: { status: 'COMPLETED', completedAt: new Date() },
  });
  await recordAudit(uow, ctx, {
    action: 'handover.completed',
    entityType: 'Handover',
    entityId: handoverId,
    after: {
      outgoingMemberIds: handover.outgoingMemberIds,
      outgoingRoleIds: handover.outgoingRoleIds,
    },
  });
  const memberIds = handover.outgoingMemberIds;
  uow.afterCommit(async () => {
    for (const id of memberIds) await refreshSessionCache(ctx, id);
  });
}

/** ON_ACCEPTANCE: done when every invite that is still alive has been accepted. */
async function maybeCompleteHandover(
  uow: UnitOfWork,
  ctx: ServiceContext,
  handoverId: string,
): Promise<void> {
  const handover = await uow.tx.handover.findUnique({ where: { id: handoverId } });
  if (!handover || handover.status !== 'PENDING' || handover.mode !== 'ON_ACCEPTANCE') return;
  const open = await uow.tx.invite.count({
    where: { handoverId, acceptedAt: null, revokedAt: null },
  });
  if (open === 0) await completeHandover(uow, ctx, handoverId);
}

export async function listHandovers(ctx: ServiceContext): Promise<{ items: HandoverView[] }> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  const rows = await forTenant(ctx.tenant.id).handover.findMany({
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true },
  });
  return { items: await Promise.all(rows.map((r) => loadHandoverView(ctx.tenant.id, r.id))) };
}

export async function getHandover(ctx: ServiceContext, id: string): Promise<HandoverView> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  return loadHandoverView(ctx.tenant.id, id);
}

/** Take the outgoing roles away now, without waiting for the remaining invites. */
export async function completeHandoverNow(ctx: ServiceContext, id: string): Promise<HandoverView> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const handover = await uow.tx.handover.findUnique({ where: { id } });
    if (!handover) throw new NotFoundError('Handover');
    if (handover.status !== 'PENDING')
      throw new ConflictError('handover.not_pending', 'This handover is already finished');
    await completeHandover(uow, ctx, id);
  });
  return loadHandoverView(ctx.tenant.id, id);
}

export async function cancelHandover(ctx: ServiceContext, id: string): Promise<HandoverView> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const handover = await uow.tx.handover.findUnique({ where: { id } });
    if (!handover) throw new NotFoundError('Handover');
    if (handover.status !== 'PENDING')
      throw new ConflictError('handover.not_pending', 'This handover is already finished');
    await uow.tx.invite.updateMany({
      where: { handoverId: id, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (handover.mode === 'AT_DATE' && handover.effectiveAt) {
      await uow.tx.memberRole.updateMany({
        where: {
          memberId: { in: handover.outgoingMemberIds },
          roleId: { in: handover.outgoingRoleIds },
          expiresAt: handover.effectiveAt,
        },
        data: { expiresAt: null },
      });
    }
    await uow.tx.handover.update({
      where: { id },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'handover.cancelled',
      entityType: 'Handover',
      entityId: id,
    });
  });
  return loadHandoverView(ctx.tenant.id, id);
}

/** Worker: AT_DATE handovers whose date has passed (the grants already expired by themselves). */
export async function applyDueHandovers(): Promise<number> {
  const due = await systemClient().handover.findMany({
    where: { status: 'PENDING', mode: 'AT_DATE', effectiveAt: { lte: new Date() } },
    select: { id: true, tenantId: true },
  });
  for (const { id, tenantId } of due) {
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
    const ctx = systemContext(tenant, 'scheduler:handovers');
    await withTenantTransaction(tenantId, (uow) => completeHandover(uow, ctx, id));
  }
  return due.length;
}
