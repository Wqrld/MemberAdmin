import {
  PERMISSIONS,
  SETUP_STEP_KEYS,
  SKIPPABLE_SETUP_STEPS,
  type Permission,
  type SetupStatus,
  type SetupStepKey,
  type SetupStepView,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction, type Prisma } from '@memberadmin/database';
import { assertPermission, can } from '../authz';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { DPA_VERSION } from '../dpa/text';
import { recordAudit } from './audit-service';
import { queueEmail } from './mailer';

/** The permission needed to act on (and so to see) each step. */
const STEP_PERMISSION: Record<SetupStepKey, Permission> = {
  branding: PERMISSIONS.SETTINGS_MANAGE,
  tiers: PERMISSIONS.MEMBERSHIPS_MANAGE,
  dues: PERMISSIONS.MEMBERSHIPS_MANAGE,
  billing: PERMISSIONS.PAYMENTS_MANAGE,
  import: PERMISSIONS.MEMBERS_WRITE,
  signupForm: PERMISSIONS.SETTINGS_MANAGE,
  board: PERMISSIONS.ROLES_MANAGE,
  dpa: PERMISSIONS.SETTINGS_MANAGE,
  email: PERMISSIONS.SETTINGS_MANAGE,
};

const DEFAULT_COLOURS = { primary: '#1d4ed8', secondary: '#0f172a', accent: '#f59e0b' };

type StoredSteps = Record<string, { dismissedAt?: string } | undefined>;

const storedSteps = (value: unknown): StoredSteps =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as StoredSteps) : {};

/**
 * Checklist state for the admin overview. Completion is derived from real data
 * on every call; only skipped steps and "hide" are stored. Steps the caller has
 * no permission for are left out (and not counted), so a treasurer sees the
 * finance steps only.
 */
export async function getSetupStatus(ctx: ServiceContext): Promise<SetupStatus> {
  const db = forTenant(ctx.tenant.id);
  const visible = SETUP_STEP_KEYS.filter((key) => can(ctx.actor, STEP_PERMISSION[key]));
  const has = (key: SetupStepKey) => visible.includes(key);
  const selfId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;

  const [
    state,
    branding,
    tiers,
    dues,
    billing,
    imports,
    form,
    otherBoard,
    openInvites,
    dpa,
    overrides,
  ] = await Promise.all([
    db.tenantSetupState.findUnique({ where: { tenantId: ctx.tenant.id } }),
    has('branding') ? db.tenantBranding.findUnique({ where: { tenantId: ctx.tenant.id } }) : null,
    has('tiers') ? db.membershipTier.count({ where: { archivedAt: null } }) : 0,
    has('dues') ? db.duesRule.count({ where: { archivedAt: null } }) : 0,
    has('billing') ? db.billingSettings.findUnique({ where: { tenantId: ctx.tenant.id } }) : null,
    has('import') ? db.importJob.count({ where: { status: 'COMPLETED' } }) : 0,
    has('signupForm')
      ? db.signupForm.findFirst({
          where: { active: true },
          orderBy: { createdAt: 'asc' },
          select: { slug: true },
        })
      : null,
    has('board')
      ? db.memberRole.count({
          where: {
            ...(selfId ? { memberId: { not: selfId } } : {}),
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
        })
      : 0,
    has('board')
      ? db.invite.count({
          where: {
            revokedAt: null,
            OR: [{ acceptedAt: { not: null } }, { expiresAt: { gt: new Date() } }],
          },
        })
      : 0,
    has('dpa') ? db.dpaSignature.count({ where: { version: DPA_VERSION } }) : 0,
    has('email') ? db.emailTemplateOverride.count() : 0,
  ]);

  const dismissed = storedSteps(state?.steps);
  const done: Record<SetupStepKey, boolean> = {
    branding:
      !!branding &&
      (!!branding.logoFileId ||
        branding.primaryColor.toLowerCase() !== DEFAULT_COLOURS.primary ||
        branding.secondaryColor.toLowerCase() !== DEFAULT_COLOURS.secondary ||
        branding.accentColor.toLowerCase() !== DEFAULT_COLOURS.accent),
    tiers: tiers > 0,
    dues: dues > 0,
    billing: !!billing?.creditorId && !!billing.creditorIbanEncrypted,
    import: imports > 0,
    signupForm: !!form,
    board: otherBoard > 0 || openInvites > 0,
    dpa: dpa > 0,
    email: overrides > 0 || !!state?.testEmailSentAt,
  };
  const detail: Partial<Record<SetupStepKey, SetupStepView['detail']>> = {
    branding: { hasLogo: !!branding?.logoFileId },
    tiers: { count: tiers },
    dues: { count: dues },
    import: { jobs: imports },
    board: { others: otherBoard, invites: openInvites },
    email: { tested: !!state?.testEmailSentAt },
  };

  const steps: SetupStepView[] = visible.map((key) => {
    const skippable = SKIPPABLE_SETUP_STEPS.includes(key);
    const view: SetupStepView = {
      key,
      state: done[key] ? 'done' : skippable && dismissed[key]?.dismissedAt ? 'skipped' : 'todo',
      skippable,
    };
    const d = detail[key];
    if (d) view.detail = d;
    return view;
  });
  const completed = steps.filter((s) => s.state !== 'todo').length;
  return {
    steps,
    completed,
    total: steps.length,
    allDone: steps.length > 0 && completed === steps.length,
    hidden: !!state?.hiddenAt,
    brandNew:
      steps.length > 0 &&
      !steps.some((s) => s.state === 'done') &&
      !state?.hiddenAt &&
      Object.keys(dismissed).length === 0,
    signupFormSlug: form?.slug ?? null,
  };
}

/** Skip ("start fresh", "not needed") or reopen one step. */
export async function setStepDismissed(
  ctx: ServiceContext,
  key: SetupStepKey,
  dismissed: boolean,
): Promise<SetupStatus> {
  if (!SKIPPABLE_SETUP_STEPS.includes(key)) {
    throw new ValidationError('This step cannot be skipped', [
      { path: 'key', message: 'not_skippable' },
    ]);
  }
  assertPermission(ctx, STEP_PERMISSION[key]);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const current = await uow.tx.tenantSetupState.findUnique({
      where: { tenantId: ctx.tenant.id },
    });
    const steps = { ...storedSteps(current?.steps) };
    if (dismissed) steps[key] = { dismissedAt: new Date().toISOString() };
    else delete steps[key];
    const data = { steps: steps as Prisma.InputJsonValue };
    await uow.tx.tenantSetupState.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, ...data },
      update: data,
    });
  });
  return getSetupStatus(ctx);
}

/** Hide or reopen the checklist for the whole association. */
export async function setSetupHidden(ctx: ServiceContext, hidden: boolean): Promise<SetupStatus> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const hiddenAt = hidden ? new Date() : null;
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.tenantSetupState.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, hiddenAt },
      update: { hiddenAt },
    });
  });
  return getSetupStatus(ctx);
}

/** Sends a sample system email to the caller's own address and ticks the "email" step. */
export async function sendSetupTestEmail(ctx: ServiceContext): Promise<SetupStatus> {
  assertPermission(ctx, STEP_PERMISSION.email);
  if (ctx.actor.type !== 'MEMBER') throw new ForbiddenError('A signed-in member is required');
  const memberId = ctx.actor.memberId;
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const me = await uow.tx.member.findUnique({
      where: { tenantId_id: { tenantId: ctx.tenant.id, id: memberId } },
      select: { email: true, firstName: true },
    });
    if (!me) throw new NotFoundError('Member not found');
    await queueEmail(uow, ctx, {
      template: 'member.application-received',
      toEmail: me.email,
      memberId,
      vars: { firstName: me.firstName },
    });
    await uow.tx.tenantSetupState.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, testEmailSentAt: new Date() },
      update: { testEmailSentAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'setup.test_email_sent',
      entityType: 'Tenant',
      entityId: ctx.tenant.id,
    });
  });
  return getSetupStatus(ctx);
}
