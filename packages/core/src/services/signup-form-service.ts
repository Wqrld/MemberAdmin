import {
  PERMISSIONS,
  type CreateSignupFormInput,
  type PublicSignupForm,
  type SignupFormConsent,
  type SignupFormView,
  type UpdateSignupFormInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { recordAudit } from './audit-service';
import { loadBillingSettings } from './billing-settings-service';
import { mandateConsentText } from './mandate-service';

const select = {
  id: true,
  slug: true,
  title: true,
  introText: true,
  tierId: true,
  customFieldIds: true,
  consents: true,
  requiresApproval: true,
  paymentOnSignup: true,
  mandateOnSignup: true,
  embedAllowedOrigins: true,
  active: true,
  blockedCount: true,
  lastBlockedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SignupFormSelect;

type Row = Prisma.SignupFormGetPayload<{ select: typeof select }>;

/**
 * Value for `Content-Security-Policy: frame-ancestors` on the SPA route
 * `/join/<slug>`: the association's own origin plus the embedding sites the
 * board allowed. The SPA host must send this header (the API does not serve
 * the page); see `docs/signup-forms.md`.
 */
export function frameAncestorsFor(origins: string[]): string {
  return ["'self'", ...origins].join(' ');
}

/**
 * Same as `frameAncestorsFor`, but safe to put into a response header that a
 * proxy copies into a CSP: only plain `http(s)://host[:port]` origins survive
 * (no paths, credentials, whitespace, `;`, `,` or wildcards); anything else is
 * dropped so stored garbage can never inject CSP directives.
 */
export function sanitizeFrameAncestors(origins: readonly string[]): string {
  const valid: string[] = [];
  for (const raw of origins) {
    if (!/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(raw)) continue;
    try {
      const u = new URL(raw);
      if (u.origin === raw.toLowerCase() || u.origin === raw) valid.push(u.origin);
    } catch {
      // skip
    }
  }
  return frameAncestorsFor([...new Set(valid)]);
}

/**
 * `frame-ancestors` value for `/join/<slug>` (used by the SPA host's
 * `auth_request`). Unknown or inactive forms get `'none'`: they render a
 * not-found page that nobody should embed.
 */
export async function getSignupFormFramePolicy(ctx: ServiceContext, slug: string): Promise<string> {
  const form = await forTenant(ctx.tenant.id).signupForm.findFirst({
    where: { slug, active: true },
    select: { embedAllowedOrigins: true },
  });
  return form ? sanitizeFrameAncestors(form.embedAllowedOrigins) : "'none'";
}

function toView(ctx: ServiceContext, row: Row, creditorReady: boolean): SignupFormView {
  const shareUrl = tenantUrl(loadEnv(), ctx.tenant, `/join/${row.slug}`);
  const title = row.title.replace(/"/g, '&quot;');
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    introText: row.introText,
    tierId: row.tierId,
    customFieldIds: row.customFieldIds,
    consents: row.consents as unknown as SignupFormConsent[],
    requiresApproval: row.requiresApproval,
    paymentOnSignup: row.paymentOnSignup,
    mandateOnSignup: row.mandateOnSignup,
    creditorReady,
    embedAllowedOrigins: row.embedAllowedOrigins,
    active: row.active,
    blockedCount: row.blockedCount,
    lastBlockedAt: row.lastBlockedAt?.toISOString() ?? null,
    shareUrl,
    embedSnippet: `<iframe src="${shareUrl}?embed=1" title="${title}" style="width:100%;border:0;min-height:720px" loading="lazy"></iframe>`,
    frameAncestors: frameAncestorsFor(row.embedAllowedOrigins),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const hasCreditor = async (ctx: ServiceContext, tx?: UnitOfWork['tx']): Promise<boolean> =>
  !!(await loadBillingSettings(ctx.tenant.id, tx)).creditorId;

/** Whether a mandate section can be offered (billing settings have a creditor ID). */
export const signupCreditorReady = (ctx: ServiceContext): Promise<boolean> => hasCreditor(ctx);

async function assertReferences(
  uow: UnitOfWork,
  input: { tierId?: string | null | undefined; customFieldIds?: string[] | undefined },
): Promise<void> {
  if (input.tierId) {
    const tier = await uow.tx.membershipTier.findFirst({
      where: { id: input.tierId, archivedAt: null },
      select: { id: true },
    });
    if (!tier) {
      throw new ValidationError('Unknown membership type', [
        { path: 'tierId', message: 'Unknown or archived tier' },
      ]);
    }
  }
  if (input.customFieldIds?.length) {
    const found = await uow.tx.customFieldDefinition.count({
      where: { id: { in: input.customFieldIds }, archivedAt: null },
    });
    if (found !== new Set(input.customFieldIds).size) {
      throw new ValidationError('Unknown custom field', [
        { path: 'customFieldIds', message: 'One or more fields do not exist' },
      ]);
    }
  }
}

function assertUniqueConsents(consents: SignupFormConsent[] | undefined): void {
  if (consents && new Set(consents.map((c) => c.purpose)).size !== consents.length) {
    throw new ValidationError('Duplicate consent purpose', [
      { path: 'consents', message: 'Each purpose may appear once' },
    ]);
  }
}

export async function listSignupForms(ctx: ServiceContext): Promise<SignupFormView[]> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const rows = await forTenant(ctx.tenant.id).signupForm.findMany({
    select,
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
  });
  const ready = await hasCreditor(ctx);
  return rows.map((r) => toView(ctx, r, ready));
}

export async function getSignupForm(ctx: ServiceContext, id: string): Promise<SignupFormView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const row = await forTenant(ctx.tenant.id).signupForm.findFirst({ where: { id }, select });
  if (!row) throw new NotFoundError('Sign-up form');
  return toView(ctx, row, await hasCreditor(ctx));
}

export async function createSignupForm(
  ctx: ServiceContext,
  input: CreateSignupFormInput,
): Promise<SignupFormView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  assertUniqueConsents(input.consents);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const clash = await uow.tx.signupForm.findFirst({
      where: { slug: input.slug },
      select: { id: true },
    });
    if (clash) throw new ConflictError('signup_form.slug_taken', 'That link name is already used');
    await assertReferences(uow, input);
    const row = await uow.tx.signupForm.create({
      data: {
        tenantId: ctx.tenant.id,
        slug: input.slug,
        title: input.title,
        introText: input.introText ?? null,
        tierId: input.tierId ?? null,
        customFieldIds: input.customFieldIds,
        consents: input.consents as unknown as Prisma.InputJsonValue,
        requiresApproval: input.requiresApproval ?? null,
        paymentOnSignup: input.paymentOnSignup,
        mandateOnSignup: input.mandateOnSignup,
        embedAllowedOrigins: input.embedAllowedOrigins,
        active: input.active,
      },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'signup_form.created',
      entityType: 'SignupForm',
      entityId: row.id,
      after: { slug: row.slug, tierId: row.tierId },
    });
    return toView(ctx, row, await hasCreditor(ctx, uow.tx));
  });
}

export async function updateSignupForm(
  ctx: ServiceContext,
  id: string,
  input: UpdateSignupFormInput,
): Promise<SignupFormView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  assertUniqueConsents(input.consents);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.signupForm.findFirst({ where: { id }, select });
    if (!before) throw new NotFoundError('Sign-up form');
    if (input.slug && input.slug !== before.slug) {
      const clash = await uow.tx.signupForm.findFirst({
        where: { slug: input.slug },
        select: { id: true },
      });
      if (clash)
        throw new ConflictError('signup_form.slug_taken', 'That link name is already used');
    }
    await assertReferences(uow, input);
    const row = await uow.tx.signupForm.update({
      where: { id },
      data: {
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.introText !== undefined ? { introText: input.introText } : {}),
        ...(input.tierId !== undefined ? { tierId: input.tierId } : {}),
        ...(input.customFieldIds !== undefined ? { customFieldIds: input.customFieldIds } : {}),
        ...(input.consents !== undefined
          ? { consents: input.consents as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.requiresApproval !== undefined
          ? { requiresApproval: input.requiresApproval }
          : {}),
        ...(input.paymentOnSignup !== undefined ? { paymentOnSignup: input.paymentOnSignup } : {}),
        ...(input.mandateOnSignup !== undefined ? { mandateOnSignup: input.mandateOnSignup } : {}),
        ...(input.embedAllowedOrigins !== undefined
          ? { embedAllowedOrigins: input.embedAllowedOrigins }
          : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'signup_form.updated',
      entityType: 'SignupForm',
      entityId: id,
      before: { slug: before.slug, active: before.active },
      after: { slug: row.slug, active: row.active },
    });
    return toView(ctx, row, await hasCreditor(ctx, uow.tx));
  });
}

export async function deleteSignupForm(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.signupForm.findFirst({
      where: { id },
      select: { id: true, slug: true },
    });
    if (!row) throw new NotFoundError('Sign-up form');
    await uow.tx.signupForm.delete({ where: { id } });
    await recordAudit(uow, ctx, {
      action: 'signup_form.deleted',
      entityType: 'SignupForm',
      entityId: id,
      before: { slug: row.slug },
    });
  });
}

/** Anonymous: what the public `/join/<slug>` page renders. Inactive forms are 404. */
export async function getPublicSignupForm(
  ctx: ServiceContext,
  slug: string,
): Promise<PublicSignupForm> {
  const db = forTenant(ctx.tenant.id);
  const form = await db.signupForm.findFirst({ where: { slug, active: true }, select });
  if (!form) throw new NotFoundError('Sign-up form', 'signup_form_not_found');

  const [tier, fieldRows] = await Promise.all([
    form.tierId
      ? db.membershipTier.findFirst({
          where: { id: form.tierId, archivedAt: null },
          select: {
            id: true,
            name: true,
            description: true,
            priceCents: true,
            currency: true,
            billingInterval: true,
          },
        })
      : null,
    db.customFieldDefinition.findMany({
      where: { id: { in: form.customFieldIds }, archivedAt: null },
      select: { id: true, key: true, label: true, type: true, options: true, required: true },
    }),
  ]);
  const settings = await loadBillingSettings(ctx.tenant.id);
  const creditorName = settings.creditorName ?? ctx.tenant.name;
  const order = new Map(form.customFieldIds.map((id, i) => [id, i]));
  const fields = fieldRows
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((f) => ({ ...f, type: f.type as string }));

  return {
    slug: form.slug,
    title: form.title,
    introText: form.introText,
    associationName: ctx.tenant.name,
    tier: tier ? { ...tier, billingInterval: tier.billingInterval as string } : null,
    fields,
    consents: form.consents as unknown as SignupFormConsent[],
    paymentOnSignup: form.paymentOnSignup,
    mandateOnSignup: form.mandateOnSignup,
    mandate:
      form.mandateOnSignup && settings.creditorId
        ? {
            creditorName: creditorName,
            creditorId: settings.creditorId,
            consentText: mandateConsentText(creditorName, settings.creditorId, ctx.tenant.locale),
          }
        : null,
    frameAncestors: frameAncestorsFor(form.embedAllowedOrigins),
  };
}

export interface PublicSignupFormSummary {
  slug: string;
  title: string;
  introText: string | null;
  tier: { name: string; priceCents: number; currency: string; billingInterval: string } | null;
}

/** Anonymous: the active forms, for a "join" page that offers a choice. */
export async function listPublicSignupForms(
  ctx: ServiceContext,
): Promise<PublicSignupFormSummary[]> {
  const db = forTenant(ctx.tenant.id);
  const forms = await db.signupForm.findMany({
    where: { active: true },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
    select: { slug: true, title: true, introText: true, tierId: true },
  });
  const tierIds = [...new Set(forms.map((f) => f.tierId).filter((v): v is string => !!v))];
  const tiers = tierIds.length
    ? await db.membershipTier.findMany({
        where: { id: { in: tierIds }, archivedAt: null },
        select: { id: true, name: true, priceCents: true, currency: true, billingInterval: true },
      })
    : [];
  const byId = new Map(tiers.map((t) => [t.id, t]));
  return forms.map((f) => {
    const tier = f.tierId ? byId.get(f.tierId) : undefined;
    return {
      slug: f.slug,
      title: f.title,
      introText: f.introText,
      tier: tier
        ? {
            name: tier.name,
            priceCents: tier.priceCents,
            currency: tier.currency,
            billingInterval: tier.billingInterval as string,
          }
        : null,
    };
  });
}
