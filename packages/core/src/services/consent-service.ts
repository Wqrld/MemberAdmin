import {
  PERMISSIONS,
  type ConsentOverview,
  type ConsentSource,
  type ConsentView,
  type GiveConsentInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertSelfOrPermission, isSelf } from '../authz';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError } from '../errors';
import { recordAudit } from './audit-service';
import { clearUnsubscribe } from './email-suppression';

const select = {
  id: true,
  purpose: true,
  givenAt: true,
  withdrawnAt: true,
  source: true,
  sourceRef: true,
  textVersion: true,
  textSnapshot: true,
} satisfies Prisma.ConsentSelect;

function toView(row: Prisma.ConsentGetPayload<{ select: typeof select }>): ConsentView {
  return {
    id: row.id,
    purpose: row.purpose,
    givenAt: row.givenAt.toISOString(),
    withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
    source: row.source as ConsentSource,
    sourceRef: row.sourceRef,
    textVersion: row.textVersion,
    textSnapshot: row.textSnapshot,
  };
}

export interface ConsentChange {
  purpose: string;
  given: boolean;
  source: ConsentSource;
  sourceRef?: string | null | undefined;
  textVersion?: string | null | undefined;
  textSnapshot?: string | null | undefined;
}

/**
 * Appends to the consent record. Idempotent: giving consent that is already in
 * force, or withdrawing consent that is not, changes nothing and returns false.
 */
export async function recordConsent(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  change: ConsentChange,
): Promise<boolean> {
  const active = await uow.tx.consent.findFirst({
    where: { memberId, purpose: change.purpose, withdrawnAt: null },
    select: { id: true },
    orderBy: { givenAt: 'desc' },
  });
  if (change.given) {
    if (active) return false;
    await uow.tx.consent.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId,
        purpose: change.purpose,
        source: change.source,
        sourceRef: change.sourceRef ?? null,
        textVersion: change.textVersion ?? null,
        textSnapshot: change.textSnapshot?.slice(0, 500) ?? null,
      },
    });
  } else {
    if (!active) return false;
    await uow.tx.consent.updateMany({
      where: { memberId, purpose: change.purpose, withdrawnAt: null },
      data: { withdrawnAt: new Date() },
    });
  }
  uow.publish({
    type: change.given ? 'consent.given' : 'consent.withdrawn',
    payload: { memberId, purpose: change.purpose, source: change.source },
  });
  await recordAudit(uow, ctx, {
    action: change.given ? 'consent.given' : 'consent.withdrawn',
    entityType: 'Member',
    entityId: memberId,
    after: { purpose: change.purpose, source: change.source, sourceRef: change.sourceRef ?? null },
  });
  return true;
}

/**
 * Records consent and keeps the legacy switches in sync: the newsletter
 * consent *is* the newsletter notification preference, and photo consent is
 * `Member.photoConsent`.
 */
export async function setConsent(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  change: ConsentChange,
): Promise<void> {
  await recordConsent(uow, ctx, memberId, change);
  if (change.purpose === 'NEWSLETTER') {
    await uow.tx.notificationPreference.upsert({
      where: { memberId },
      create: { memberId, tenantId: ctx.tenant.id, newsletters: change.given },
      update: { newsletters: change.given },
    });
    if (change.given) await clearUnsubscribeOf(uow, ctx.tenant.id, memberId);
  } else if (change.purpose === 'PHOTO') {
    await uow.tx.member.update({ where: { id: memberId }, data: { photoConsent: change.given } });
  }
}

export async function getConsentOverview(
  ctx: ServiceContext,
  memberId: string,
): Promise<ConsentOverview> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.MEMBERS_READ);
  const db = forTenant(ctx.tenant.id);
  const member = await db.member.findFirst({ where: { id: memberId }, select: { id: true } });
  if (!member) throw new NotFoundError('Member');
  const rows = await db.consent.findMany({
    where: { memberId },
    select,
    orderBy: [{ givenAt: 'desc' }, { id: 'desc' }],
  });
  const history = rows.map(toView);
  return { current: history.filter((c) => c.withdrawnAt === null), history };
}

function assertOwn(ctx: ServiceContext, memberId: string): void {
  if (!isSelf(ctx.actor, memberId)) {
    throw new ForbiddenError('Consent can only be given or withdrawn by the member themselves');
  }
}

export async function giveOwnConsent(
  ctx: ServiceContext,
  memberId: string,
  input: GiveConsentInput,
): Promise<ConsentOverview> {
  assertOwn(ctx, memberId);
  await withTenantTransaction(ctx.tenant.id, (uow) =>
    setConsent(uow, ctx, memberId, {
      purpose: input.purpose,
      given: true,
      source: 'PROFILE',
      textVersion: input.textVersion,
    }),
  );
  return getConsentOverview(ctx, memberId);
}

export async function withdrawOwnConsent(
  ctx: ServiceContext,
  memberId: string,
  purpose: string,
): Promise<ConsentOverview> {
  assertOwn(ctx, memberId);
  await withTenantTransaction(ctx.tenant.id, (uow) =>
    setConsent(uow, ctx, memberId, { purpose, given: false, source: 'PROFILE' }),
  );
  return getConsentOverview(ctx, memberId);
}

/** Opting back in lifts an earlier one-click unsubscribe (bounces and complaints stay). */
export async function clearUnsubscribeOf(
  uow: UnitOfWork,
  tenantId: string,
  memberId: string,
): Promise<void> {
  const member = await uow.tx.member.findUnique({
    where: { id: memberId },
    select: { email: true },
  });
  if (member) await clearUnsubscribe(uow.tx, tenantId, member.email);
}
