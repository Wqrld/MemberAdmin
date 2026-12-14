import {
  CAMPAIGN_VARIABLES,
  PERMISSIONS,
  memberFilterSchema,
  type CampaignAttachment,
  type CampaignAudienceInput,
  type CampaignComposerInfo,
  type CampaignDetail,
  type CampaignMessageView,
  type CampaignMessagesQuery,
  type CampaignTestSendInput,
  type CampaignExcluded,
  type CampaignListQuery,
  type CampaignPreview,
  type CampaignPreviewInput,
  type CampaignSendResult,
  type CampaignView,
  type CreateCampaignInput,
  type Page,
  type UpdateCampaignInput,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  systemClient,
  withTenantTransaction,
  type UnitOfWork,
} from '@memberadmin/database';
import { assertPermission } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import { primaryDomainSelect, primaryHostnameOf } from '../tenancy/tenant-resolver';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import {
  campaignHtmlToText,
  campaignLayout,
  emailizeCampaignHtml,
  isEmptyCampaignHtml,
  sanitizeCampaignHtml,
} from '../email/campaign-html';
import { escapeHtml, findPlaceholders, renderPlaceholders } from '../email/template-engine';
import { templateLocaleFor } from '../email/defaults';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { isModuleEnabled } from './module-service';
import { enqueueBulk } from '../queue/queues';
import { displayName } from './auth-service';
import { recordAudit } from './audit-service';
import { discardFileInTx } from './file-service';
import { signUnsubscribeToken, unsubscribeUrl } from './email-deliverability-service';
import { suppressedAddresses } from './email-suppression';
import { currentGroupMembership } from './group-membership';
import { compileMemberWhere } from './member-filter';

export function audienceWhere(audience: CampaignAudienceInput): Prisma.MemberWhereInput {
  const where: Prisma.MemberWhereInput = {
    deletedAt: null,
    status: { notIn: ['BLOCKED', 'REJECTED'] },
  };

  if (audience.memberIds?.length) {
    where.id = { in: audience.memberIds };
    return where;
  }
  if (audience.statuses?.length) where.status = { in: audience.statuses };
  if (audience.groupIds?.length)
    where.groupMemberships = {
      some: { groupId: { in: audience.groupIds }, ...currentGroupMembership() },
    };
  if (audience.committeeIds?.length) {
    where.committeeMemberships = {
      some: { committeeId: { in: audience.committeeIds }, endedAt: null },
    };
  }
  return where;
}

/**
 * The complete audience predicate: the simple selectors plus the member filter
 * and/or saved filter (resolved now, so a saved filter stays current). An
 * explicit `memberIds` list wins over everything else.
 */
export async function resolveAudienceWhere(
  tenantId: string,
  audience: CampaignAudienceInput,
): Promise<Prisma.MemberWhereInput> {
  const simple = audienceWhere(audience);
  if (audience.memberIds?.length) return simple;

  const filters = [];
  if (audience.filter) filters.push(audience.filter);
  if (audience.savedFilterId) {
    const saved = await forTenant(tenantId).savedFilter.findFirst({
      where: { id: audience.savedFilterId },
      select: { definition: true },
    });
    if (!saved)
      throw new ValidationError('The saved filter no longer exists', [
        { path: 'audience.savedFilterId', message: 'not_found' },
      ]);
    filters.push(memberFilterSchema.parse(saved.definition));
  }
  if (filters.length === 0) return simple;
  const compiled = await compileMemberWhere(tenantId, { filters });
  return { AND: [simple, compiled] };
}

interface AudienceMember {
  id: string;
  email: string;
  notificationPreference: { newsletters: boolean } | null;
}

export interface ResolvedRecipients {
  recipients: AudienceMember[];
  excluded: CampaignExcluded;
}

/** Applies the marketing rules: newsletter consent, then the suppression list. */
export async function resolveRecipients(
  tx: ReturnType<typeof forTenant> | Prisma.TransactionClient,
  tenantId: string,
  audience: CampaignAudienceInput,
): Promise<ResolvedRecipients> {
  const where = await resolveAudienceWhere(tenantId, audience);
  const members = (await (tx as Prisma.TransactionClient).member.findMany({
    where,
    select: { id: true, email: true, notificationPreference: { select: { newsletters: true } } },
    orderBy: { id: 'asc' },
  })) as AudienceMember[];

  const consenting = members.filter((m) => m.notificationPreference?.newsletters !== false);
  const addressable = consenting.filter((m) => m.email?.includes('@'));
  const suppressed = await suppressedAddresses(
    tx as Prisma.TransactionClient,
    tenantId,
    addressable.map((m) => m.email),
  );
  const recipients = addressable.filter((m) => !suppressed.has(m.email.toLowerCase()));
  return {
    recipients,
    excluded: {
      noNewsletterConsent: members.length - consenting.length,
      suppressed: addressable.length - recipients.length,
      noEmail: consenting.length - addressable.length,
    },
  };
}

// --- rendering ------------------------------------------------------------------

const CAMPAIGN_VARIABLE_NAMES = new Set(CAMPAIGN_VARIABLES.map((v) => v.name));

export function unknownCampaignVariables(...texts: Array<string | null | undefined>): string[] {
  return findPlaceholders(texts.filter(Boolean).join('\n')).filter(
    (name) => !CAMPAIGN_VARIABLE_NAMES.has(name),
  );
}

const money = (cents: number, currency: string, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);

/** Merge values for one member. Open amount = what is still unpaid on their open charges. */
export async function campaignMemberVars(
  tenant: Pick<TenantContext, 'id' | 'slug' | 'primaryHostname' | 'name' | 'locale' | 'currency'>,
  memberId: string,
  unsubscribeLink: string,
): Promise<Record<string, string>> {
  const db = forTenant(tenant.id);
  const [member, open] = await Promise.all([
    db.member.findUnique({
      where: { id: memberId },
      select: {
        email: true,
        firstName: true,
        preferredName: true,
        namePrefix: true,
        lastName: true,
      },
    }),
    db.charge.aggregate({
      where: { memberId, status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
      _sum: { amountCents: true, paidCents: true },
      _count: { _all: true },
    }),
  ]);
  if (!member) throw new NotFoundError('Member');
  const openCents = (open._sum.amountCents ?? 0) - (open._sum.paidCents ?? 0);
  const first = member.preferredName?.trim() || member.firstName;
  const last = [member.namePrefix, member.lastName].filter(Boolean).join(' ');
  return {
    first_name: first,
    last_name: last,
    full_name: [first, last].filter(Boolean).join(' '),
    email: member.email,
    association_name: tenant.name,
    open_amount: openCents > 0 ? money(openCents, tenant.currency, tenant.locale) : '',
    open_invoice_count: open._count._all > 0 ? String(open._count._all) : '',
    portal_url: tenantUrl(loadEnv(), tenant),
    unsubscribe_url: unsubscribeLink,
  };
}

export interface RenderedCampaignMail {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
}

/** Brand bits the campaign layout needs; loaded once per send, not per recipient. */
export interface CampaignBrand {
  primaryColor: string;
  /** Absolute URL of a public logo, or null. */
  logoUrl: string | null;
  /** Absolute base URL relative links and images resolve against. */
  baseUrl: string;
}

export async function loadCampaignBrand(
  tenant: Pick<TenantContext, 'id' | 'slug' | 'primaryHostname'>,
): Promise<CampaignBrand> {
  const baseUrl = tenantUrl(loadEnv(), tenant).replace(/\/+$/, '');
  const branding = await forTenant(tenant.id).tenantBranding.findUnique({
    where: { tenantId: tenant.id },
    select: {
      primaryColor: true,
      logoFile: { select: { storageKey: true, isPublic: true, deletedAt: true } },
    },
  });
  let logoUrl: string | null = null;
  const logo = branding?.logoFile;
  if (logo && logo.isPublic && !logo.deletedAt) {
    const url = ports.storage().publicUrl(logo.storageKey);
    logoUrl = url.startsWith('/') ? `${baseUrl}${url}` : url;
  }
  return { primaryColor: branding?.primaryColor ?? '#1d4ed8', logoUrl, baseUrl };
}

const DEFAULT_BRAND: CampaignBrand = {
  primaryColor: '#1d4ed8',
  logoUrl: null,
  baseUrl: 'https://localhost',
};

function campaignFooter(vars: Record<string, string>, locale: string): string {
  const nl = templateLocaleFor(locale) === 'nl';
  const name = escapeHtml(vars.association_name ?? '');
  const link = escapeHtml(vars.unsubscribe_url ?? '');
  const why = nl
    ? `Je ontvangt deze mail omdat je lid bent van ${name}.`
    : `You are receiving this because you are a member of ${name}.`;
  const unsubscribe = nl ? 'Afmelden voor nieuwsbrieven' : 'Unsubscribe from newsletters';
  return `${why}<br><a href="${link}" style="color:#6b7280;text-decoration:underline">${unsubscribe}</a>`;
}

/**
 * Renders one campaign mail for one recipient. Merge values are substituted
 * first (HTML-escaped: a member's name is user input), then the result is
 * sanitised to the editor's vocabulary and made email-safe, so neither the
 * author nor a merge value can smuggle markup in.
 */
export function renderCampaignMail(
  campaign: { subject: string; bodyHtml: string; bodyText: string | null },
  vars: Record<string, string>,
  locale: string,
  brand: CampaignBrand = DEFAULT_BRAND,
): RenderedCampaignMail {
  const link = vars.unsubscribe_url ?? '';
  const merged = sanitizeCampaignHtml(renderPlaceholders(campaign.bodyHtml, vars, { html: true }));
  const body = emailizeCampaignHtml(merged, {
    primaryColor: brand.primaryColor,
    baseUrl: brand.baseUrl,
  });
  const html = campaignLayout({
    body,
    primaryColor: brand.primaryColor,
    associationName: vars.association_name ?? '',
    logoUrl: brand.logoUrl,
    footerHtml: campaignFooter(vars, locale),
  });
  // An old plain-text source (from before the editor) wins; otherwise derive it.
  const textBody = campaign.bodyText
    ? renderPlaceholders(campaign.bodyText, vars, { html: false })
    : campaignHtmlToText(merged);
  return {
    subject: renderPlaceholders(campaign.subject, vars, { html: false }).replace(/[\r\n]+/g, ' '),
    html,
    text: `${textBody}\n\n-- \n${vars.association_name ?? ''}\n${link}`,
    headers: {
      'List-Unsubscribe': `<${link}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

type RenderTenant = Pick<
  TenantContext,
  'id' | 'slug' | 'primaryHostname' | 'name' | 'locale' | 'currency'
>;

/** Everything the worker needs to send one queued campaign message. */
export async function renderCampaignMessage(
  tenant: RenderTenant,
  message: { id: string; memberId: string | null; toEmail: string },
  campaign: { subject: string; bodyHtml: string; bodyText: string | null },
  memberLocale?: string | null,
  brand?: CampaignBrand,
): Promise<RenderedCampaignMail> {
  const link = unsubscribeUrl(tenant, signUnsubscribeToken(tenant.id, message.toEmail, message.id));
  const vars = message.memberId
    ? await campaignMemberVars(tenant, message.memberId, link)
    : {
        first_name: '',
        last_name: '',
        full_name: '',
        email: message.toEmail,
        association_name: tenant.name,
        open_amount: '',
        open_invoice_count: '',
        portal_url: tenantUrl(loadEnv(), tenant),
        unsubscribe_url: link,
      };
  return renderCampaignMail(
    campaign,
    vars,
    memberLocale || tenant.locale,
    brand ?? (await loadCampaignBrand(tenant)),
  );
}

// --- views ----------------------------------------------------------------------

/** Combined size of a campaign's attachments. Every recipient gets a copy. */
export const MAX_CAMPAIGN_ATTACHMENT_BYTES = 7 * 1024 * 1024;
/** Test mails per association per hour: enough to iterate, too few to abuse. */
const TEST_SENDS_PER_HOUR = 30;
export const CAMPAIGN_TEST_TEMPLATE = 'campaign.test';

type CampaignRow = {
  id: string;
  subject: string;
  status: string;
  recipientCount: number;
  scheduledAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function toView(campaign: CampaignRow): CampaignView {
  return {
    id: campaign.id,
    subject: campaign.subject,
    status: campaign.status,
    recipientCount: campaign.recipientCount,
    scheduledAt: campaign.scheduledAt?.toISOString() ?? null,
    sentAt: campaign.sentAt?.toISOString() ?? null,
    createdAt: campaign.createdAt.toISOString(),
    updatedAt: campaign.updatedAt.toISOString(),
  };
}

async function contactEmailOf(tenantId: string): Promise<string | null> {
  const tenant = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { contactEmail: true },
  });
  return tenant?.contactEmail || null;
}

export async function getComposerInfo(ctx: ServiceContext): Promise<CampaignComposerInfo> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  return {
    items: CAMPAIGN_VARIABLES,
    defaultReplyTo: await contactEmailOf(ctx.tenant.id),
    maxAttachmentBytes: MAX_CAMPAIGN_ATTACHMENT_BYTES,
  };
}

export async function listCampaigns(
  ctx: ServiceContext,
  query: CampaignListQuery,
): Promise<Page<CampaignView>> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  const db = forTenant(ctx.tenant.id);

  const items = await db.emailCampaign.findMany({
    where: query.status ? { status: query.status } : {},
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page.map(toView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

async function loadAttachments(tenantId: string, ids: string[]): Promise<CampaignAttachment[]> {
  if (ids.length === 0) return [];
  const files = await forTenant(tenantId).fileObject.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, filename: true, contentType: true, sizeBytes: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  return ids.flatMap((id) => {
    const file = byId.get(id);
    return file ? [file] : [];
  });
}

/** `GET /campaigns/:id`: the draft with its body, for the editor. */
export async function getCampaign(
  ctx: ServiceContext,
  campaignId: string,
): Promise<CampaignDetail> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  const db = forTenant(ctx.tenant.id);
  const campaign = await db.emailCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new NotFoundError('Campaign');
  const [grouped, attachments, defaultReplyTo] = await Promise.all([
    db.emailMessage.groupBy({
      by: ['status'],
      where: { campaignId },
      _count: { _all: true },
    }),
    loadAttachments(ctx.tenant.id, campaign.attachmentFileIds),
    contactEmailOf(ctx.tenant.id),
  ]);
  return {
    ...toView(campaign),
    bodyHtml: campaign.bodyHtml,
    bodyText: campaign.bodyText,
    audience: campaign.audience as unknown as CampaignAudienceInput,
    attachmentFileIds: campaign.attachmentFileIds,
    attachments,
    replyTo: campaign.replyTo,
    defaultReplyTo,
    completedAt: campaign.completedAt?.toISOString() ?? null,
    stats: Object.fromEntries(grouped.map((g) => [g.status, g._count._all])),
    excluded: campaign.excluded
      ? { noEmail: 0, ...(campaign.excluded as unknown as Omit<CampaignExcluded, 'noEmail'>) }
      : null,
  };
}

/** `GET /campaigns/:id/messages`: per-recipient delivery log of a sent campaign. */
export async function listCampaignMessages(
  ctx: ServiceContext,
  campaignId: string,
  query: CampaignMessagesQuery,
): Promise<Page<CampaignMessageView>> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  const db = forTenant(ctx.tenant.id);
  const campaign = await db.emailCampaign.findUnique({
    where: { id: campaignId },
    select: { id: true },
  });
  if (!campaign) throw new NotFoundError('Campaign');

  const q = query.q?.trim();
  const rows = await db.emailMessage.findMany({
    where: {
      campaignId,
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { toEmail: { contains: q, mode: 'insensitive' } },
              { member: { firstName: { contains: q, mode: 'insensitive' } } },
              { member: { lastName: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      memberId: true,
      toEmail: true,
      status: true,
      error: true,
      sentAt: true,
      member: {
        select: { firstName: true, preferredName: true, namePrefix: true, lastName: true },
      },
    },
    orderBy: { id: 'asc' },
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: page.map((row) => ({
      id: row.id,
      memberId: row.memberId,
      memberName: row.member ? displayName(row.member) : null,
      toEmail: row.toEmail,
      status: row.status,
      error: row.error,
      sentAt: row.sentAt?.toISOString() ?? null,
    })),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

async function assertSavedFilterUsable(
  ctx: ServiceContext,
  audience: CampaignAudienceInput | undefined,
) {
  if (!audience?.savedFilterId) return;
  const saved = await forTenant(ctx.tenant.id).savedFilter.findFirst({
    where: { id: audience.savedFilterId },
    select: { ownerId: true },
  });
  const mine = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
  if (!saved || (saved.ownerId !== null && saved.ownerId !== mine && ctx.actor.type !== 'SYSTEM')) {
    throw new ValidationError('That saved filter does not exist', [
      { path: 'audience.savedFilterId', message: 'not_found' },
    ]);
  }
}

/** Attachments must be this association's own, live email attachments, within the size limit. */
async function assertAttachmentsUsable(ctx: ServiceContext, ids: string[] | undefined) {
  if (!ids?.length) return;
  const unique = [...new Set(ids)];
  const files = await forTenant(ctx.tenant.id).fileObject.findMany({
    where: { id: { in: unique }, deletedAt: null, purpose: 'EMAIL_ATTACHMENT' },
    select: { id: true, sizeBytes: true },
  });
  if (files.length !== unique.length) {
    throw new ValidationError('An attachment no longer exists', [
      { path: 'attachmentFileIds', message: 'not_found' },
    ]);
  }
  const total = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  if (total > MAX_CAMPAIGN_ATTACHMENT_BYTES) {
    throw new ValidationError('The attachments are too large together', [
      { path: 'attachmentFileIds', message: 'too_large' },
    ]);
  }
}

export async function previewCampaign(
  ctx: ServiceContext,
  input: CampaignPreviewInput,
): Promise<CampaignPreview> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  await assertSavedFilterUsable(ctx, input.audience);

  const db = forTenant(ctx.tenant.id);
  const { recipients, excluded } = await resolveRecipients(db, ctx.tenant.id, input.audience);

  const preview: CampaignPreview = {
    recipientCount: recipients.length,
    sampleRecipients: recipients.slice(0, 5).map((m) => maskEmail(m.email)),
    excluded,
    unknownVariables: unknownCampaignVariables(input.subject, input.bodyHtml),
  };

  const target = input.memberId
    ? await db.member.findUnique({
        where: { id: input.memberId },
        select: { id: true, email: true },
      })
    : (recipients[0] ?? null);
  if (input.memberId && !target) throw new NotFoundError('Member');
  if (target) {
    const vars = await campaignMemberVars(
      ctx.tenant,
      target.id,
      unsubscribeUrl(ctx.tenant, 'preview'),
    );
    const mail = renderCampaignMail(
      { subject: input.subject, bodyHtml: input.bodyHtml, bodyText: null },
      vars,
      ctx.tenant.locale,
      await loadCampaignBrand(ctx.tenant),
    );
    preview.rendered = {
      memberId: target.id,
      toEmail: maskEmail(target.email),
      subject: mail.subject,
      html: mail.html,
    };
  }
  return preview;
}

export async function createCampaign(
  ctx: ServiceContext,
  input: CreateCampaignInput,
): Promise<CampaignView> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  await assertSavedFilterUsable(ctx, input.audience);
  await assertAttachmentsUsable(ctx, input.attachmentFileIds);
  const bodyHtml = sanitizeCampaignHtml(input.bodyHtml);
  if (input.scheduledAt) assertSendable({ subject: input.subject, bodyHtml });

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const campaign = await uow.tx.emailCampaign.create({
      data: {
        tenantId: ctx.tenant.id,
        subject: input.subject,
        bodyHtml,
        bodyText: input.bodyText ?? null,
        audience: input.audience as Prisma.InputJsonValue,
        attachmentFileIds: [...new Set(input.attachmentFileIds)],
        replyTo: input.replyTo ?? null,
        scheduledAt: input.scheduledAt ?? null,
        status: input.scheduledAt ? 'SCHEDULED' : 'DRAFT',
        createdById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'campaign.created',
      entityType: 'EmailCampaign',
      entityId: campaign.id,
      after: { subject: campaign.subject },
    });
    return toView(campaign);
  });
}

export async function updateCampaign(
  ctx: ServiceContext,
  campaignId: string,
  input: UpdateCampaignInput,
): Promise<CampaignView> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  await assertSavedFilterUsable(ctx, input.audience);
  await assertAttachmentsUsable(ctx, input.attachmentFileIds);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.emailCampaign.findUnique({ where: { id: campaignId } });
    if (!before) throw new NotFoundError('Campaign');
    assertEditable(before.status);

    const { audience, bodyHtml, attachmentFileIds, ...rest } = input;
    const nextBody = bodyHtml !== undefined ? sanitizeCampaignHtml(bodyHtml) : undefined;
    const nextStatus =
      input.scheduledAt !== undefined ? (input.scheduledAt ? 'SCHEDULED' : 'DRAFT') : undefined;
    if (nextStatus === 'SCHEDULED') {
      assertSendable({
        subject: rest.subject ?? before.subject,
        bodyHtml: nextBody ?? before.bodyHtml,
      });
    }
    const campaign = await uow.tx.emailCampaign.update({
      where: { id: campaignId },
      data: {
        ...rest,
        ...(nextBody !== undefined ? { bodyHtml: nextBody } : {}),
        ...(attachmentFileIds ? { attachmentFileIds: [...new Set(attachmentFileIds)] } : {}),
        ...(audience ? { audience: audience as Prisma.InputJsonValue } : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'campaign.updated',
      entityType: 'EmailCampaign',
      entityId: campaignId,
    });
    return toView(campaign);
  });
}

/**
 * Deletes a campaign that never went out. Its attachments go too, unless
 * another campaign still uses them (a duplicate shares its source's files).
 */
export async function deleteCampaign(ctx: ServiceContext, campaignId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const campaign = await uow.tx.emailCampaign.findUnique({
      where: { id: campaignId },
      select: {
        status: true,
        subject: true,
        attachmentFileIds: true,
        _count: { select: { messages: true } },
      },
    });
    if (!campaign) throw new NotFoundError('Campaign');
    if (
      campaign.status === 'SENDING' ||
      campaign.status === 'SENT' ||
      campaign._count.messages > 0
    ) {
      throw new ConflictError(
        'campaign.already_sent',
        'A campaign that was sent cannot be deleted',
      );
    }
    await uow.tx.emailCampaign.delete({ where: { id: campaignId } });

    if (campaign.attachmentFileIds.length > 0) {
      const stillUsed = await uow.tx.emailCampaign.findMany({
        where: { attachmentFileIds: { hasSome: campaign.attachmentFileIds } },
        select: { attachmentFileIds: true },
      });
      const used = new Set(stillUsed.flatMap((c) => c.attachmentFileIds));
      for (const fileId of campaign.attachmentFileIds) {
        if (!used.has(fileId)) await discardFileInTx(uow, ctx, fileId);
      }
    }
    await recordAudit(uow, ctx, {
      action: 'campaign.deleted',
      entityType: 'EmailCampaign',
      entityId: campaignId,
      before: { subject: campaign.subject },
    });
  });
}

/** Copies any campaign (sent or not) into a new draft: the usual way to reuse last month's newsletter. */
export async function duplicateCampaign(
  ctx: ServiceContext,
  campaignId: string,
): Promise<CampaignView> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const source = await uow.tx.emailCampaign.findUnique({ where: { id: campaignId } });
    if (!source) throw new NotFoundError('Campaign');
    const live = await uow.tx.fileObject.findMany({
      where: { id: { in: source.attachmentFileIds }, deletedAt: null },
      select: { id: true },
    });
    const liveIds = new Set(live.map((f) => f.id));
    const copy = await uow.tx.emailCampaign.create({
      data: {
        tenantId: ctx.tenant.id,
        subject: source.subject,
        bodyHtml: source.bodyHtml,
        bodyText: source.bodyText,
        audience: source.audience as Prisma.InputJsonValue,
        attachmentFileIds: source.attachmentFileIds.filter((id) => liveIds.has(id)),
        replyTo: source.replyTo,
        status: 'DRAFT',
        createdById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'campaign.duplicated',
      entityType: 'EmailCampaign',
      entityId: copy.id,
      after: { from: campaignId, subject: copy.subject },
    });
    return toView(copy);
  });
}

/** Back from SCHEDULED to DRAFT. */
export async function unscheduleCampaign(
  ctx: ServiceContext,
  campaignId: string,
): Promise<CampaignView> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const updated = await uow.tx.emailCampaign.updateMany({
      where: { id: campaignId, status: 'SCHEDULED' },
      data: { status: 'DRAFT', scheduledAt: null },
    });
    const campaign = await uow.tx.emailCampaign.findUnique({ where: { id: campaignId } });
    if (!campaign) throw new NotFoundError('Campaign');
    if (updated.count === 0) {
      assertEditable(campaign.status);
      return toView(campaign);
    }
    await recordAudit(uow, ctx, {
      action: 'campaign.unscheduled',
      entityType: 'EmailCampaign',
      entityId: campaignId,
    });
    return toView(campaign);
  });
}

/**
 * Sends the saved campaign to the caller (default) or up to five members, as
 * each of them would receive it, with "[Test]" in the subject. Test mails do
 * not count towards the campaign's stats and skip the consent check: they are
 * asked for by the recipient's own board.
 */
export async function sendCampaignTest(
  ctx: ServiceContext,
  campaignId: string,
  input: CampaignTestSendInput,
): Promise<{ sentTo: string[] }> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  if (ctx.actor.type !== 'MEMBER')
    throw new ForbiddenError('Only a signed-in member can send a test');
  const actorId = ctx.actor.memberId;
  const db = forTenant(ctx.tenant.id);

  const campaign = await db.emailCampaign.findUnique({
    where: { id: campaignId },
    select: { id: true, subject: true, bodyHtml: true },
  });
  if (!campaign) throw new NotFoundError('Campaign');
  assertSendable(campaign);

  const recent = await db.emailMessage.count({
    where: {
      template: CAMPAIGN_TEST_TEMPLATE,
      createdAt: { gte: new Date(Date.now() - 3_600_000) },
    },
  });
  const wanted = input.emails?.length ? [...new Set(input.emails)] : null;
  if (recent + (wanted?.length ?? 1) > TEST_SENDS_PER_HOUR) {
    throw new RateLimitError(600, 'Too many test mails this hour; try again later');
  }

  const members = wanted
    ? await db.member.findMany({
        where: { email: { in: wanted }, deletedAt: null },
        select: { id: true, email: true },
      })
    : await db.member.findMany({ where: { id: actorId }, select: { id: true, email: true } });
  if (wanted) {
    const known = new Set(members.map((m) => m.email.toLowerCase()));
    const unknown = wanted.filter((e) => !known.has(e));
    if (unknown.length > 0) {
      throw new ValidationError('Test mails can only go to members of this association', [
        { path: 'emails', message: `not_a_member:${unknown.join(',')}` },
      ]);
    }
  }
  if (members.length === 0) throw new NotFoundError('Member');

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const created = await uow.tx.emailMessage.createManyAndReturn({
      data: members.map((m) => ({
        tenantId: ctx.tenant.id,
        kind: 'TRANSACTIONAL' as const,
        memberId: m.id,
        toEmail: m.email,
        subject: `[Test] ${campaign.subject}`.slice(0, 300),
        template: CAMPAIGN_TEST_TEMPLATE,
        payload: { campaignId } as Prisma.InputJsonValue,
        status: 'QUEUED' as const,
      })),
      select: { id: true },
    });
    uow.afterCommit(() =>
      enqueueBulk(
        'email',
        created.map((row) => ({ payload: { emailMessageId: row.id, tenantId: ctx.tenant.id } })),
      ),
    );
    await recordAudit(uow, ctx, {
      action: 'campaign.test_sent',
      entityType: 'EmailCampaign',
      entityId: campaignId,
      after: { recipients: members.length },
    });
    return { sentTo: members.map((m) => m.email) };
  });
}

/**
 * Resolves the audience to concrete recipients and queues the mail inside one
 * transaction, so the count is exact. The status flip (DRAFT/SCHEDULED ->
 * SENDING) is a compare-and-set first: two workers sweeping at once, or a
 * double click, cannot send the same campaign twice. The campaign stays
 * SENDING until every message has reached a final state.
 */
export async function dispatchCampaignInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  campaignId: string,
): Promise<CampaignSendResult> {
  const claimed = await uow.tx.emailCampaign.updateMany({
    where: { id: campaignId, status: { in: ['DRAFT', 'SCHEDULED', 'FAILED'] } },
    data: { status: 'SENDING' },
  });
  const campaign = await uow.tx.emailCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new NotFoundError('Campaign');
  if (claimed.count === 0) assertEditable(campaign.status);
  assertSendable(campaign);

  const { recipients, excluded } = await resolveRecipients(
    uow.tx,
    ctx.tenant.id,
    campaign.audience as unknown as CampaignAudienceInput,
  );

  const created = await uow.tx.emailMessage.createManyAndReturn({
    data: recipients.map((member) => ({
      tenantId: ctx.tenant.id,
      kind: 'CAMPAIGN' as const,
      campaignId,
      memberId: member.id,
      toEmail: member.email,
      subject: campaign.subject,
      status: 'QUEUED' as const,
    })),
    select: { id: true },
  });
  const messageIds = created.map((row) => row.id);
  const now = new Date();

  const sent = await uow.tx.emailCampaign.update({
    where: { id: campaignId },
    data: {
      // Nobody to send to: done straight away.
      status: messageIds.length === 0 ? 'SENT' : 'SENDING',
      sentAt: now,
      completedAt: messageIds.length === 0 ? now : null,
      recipientCount: recipients.length,
      excluded: { ...excluded },
    },
  });

  uow.afterCommit(() => enqueueCampaignMessages(ctx.tenant.id, messageIds));

  await recordAudit(uow, ctx, {
    action: 'campaign.sent',
    entityType: 'EmailCampaign',
    entityId: campaignId,
    after: { recipientCount: recipients.length, excluded },
  });
  return { ...toView(sent), excluded };
}

/**
 * Campaign mail queues behind transactional mail (BullMQ runs jobs without a
 * priority first), so a newsletter to 2,000 members never delays a login
 * link. The job id is the message id, which makes re-queueing a no-op while
 * the job still exists.
 */
async function enqueueCampaignMessages(tenantId: string, messageIds: string[]): Promise<void> {
  await enqueueBulk(
    'email',
    messageIds.map((id) => ({
      payload: { emailMessageId: id, tenantId },
      options: { priority: 10, jobId: `campaign-msg-${id}` },
    })),
  );
}

export async function sendCampaign(
  ctx: ServiceContext,
  campaignId: string,
): Promise<CampaignSendResult> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  return withTenantTransaction(ctx.tenant.id, (uow) => dispatchCampaignInTx(uow, ctx, campaignId), {
    timeoutMs: 120_000,
  });
}

export async function scheduleCampaign(
  ctx: ServiceContext,
  campaignId: string,
  scheduledAt: Date,
): Promise<CampaignView> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const campaign = await uow.tx.emailCampaign.findUnique({
      where: { id: campaignId },
      select: { status: true, subject: true, bodyHtml: true },
    });
    if (!campaign) throw new NotFoundError('Campaign');
    assertEditable(campaign.status);
    assertSendable(campaign);

    const updated = await uow.tx.emailCampaign.update({
      where: { id: campaignId },
      data: { status: 'SCHEDULED', scheduledAt },
    });
    await recordAudit(uow, ctx, {
      action: 'campaign.scheduled',
      entityType: 'EmailCampaign',
      entityId: campaignId,
      after: { scheduledAt: scheduledAt.toISOString() },
    });
    return toView(updated);
  });
}

/**
 * One-off mail to a concrete selection (bulk action `email`). Creates a
 * campaign with an explicit member list and sends it straight away, so it
 * shows up in the campaign list with its stats like any other mailing.
 */
export async function sendBulkEmail(
  ctx: ServiceContext,
  input: {
    memberIds: string[];
    subject: string;
    bodyHtml: string;
    bodyText?: string | null | undefined;
    dryRun: boolean;
  },
): Promise<{ campaignId?: string; recipients: number; excluded: ResolvedRecipients['excluded'] }> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  const audience: CampaignAudienceInput = { memberIds: input.memberIds };
  if (input.dryRun) {
    const { recipients, excluded } = await resolveRecipients(
      forTenant(ctx.tenant.id),
      ctx.tenant.id,
      audience,
    );
    return { recipients: recipients.length, excluded };
  }
  const draft = await createCampaign(ctx, {
    subject: input.subject,
    bodyHtml: input.bodyHtml,
    bodyText: input.bodyText ?? null,
    audience,
    attachmentFileIds: [],
  });
  const sent = await sendCampaign(ctx, draft.id);
  return { campaignId: draft.id, recipients: sent.recipientCount, excluded: sent.excluded };
}

/**
 * SENDING -> SENT once no message is still queued. Called by the worker after
 * each campaign message and by the sweep, so a lost callback cannot leave a
 * campaign "sending" forever.
 */
export async function finalizeCampaignIfDone(
  tenantId: string,
  campaignId: string,
): Promise<boolean> {
  const db = forTenant(tenantId);
  const pending = await db.emailMessage.count({ where: { campaignId, status: 'QUEUED' } });
  if (pending > 0) return false;
  const done = await db.emailCampaign.updateMany({
    where: { id: campaignId, status: 'SENDING' },
    data: { status: 'SENT', completedAt: new Date() },
  });
  return done.count > 0;
}

/** Messages of a SENDING campaign that have sat queued this long get their job re-added. */
const REQUEUE_AFTER_MS = 15 * 60_000;

async function sweepSendingCampaigns(tenantId: string, now: Date): Promise<void> {
  const db = forTenant(tenantId);
  const sending = await db.emailCampaign.findMany({
    where: { status: 'SENDING' },
    select: { id: true, sentAt: true },
    take: 20,
  });
  for (const campaign of sending) {
    if (await finalizeCampaignIfDone(tenantId, campaign.id)) continue;
    // Redis lost the jobs (restart without persistence, flush): queue them again.
    // Same job ids, so messages whose job still exists are not doubled.
    if (campaign.sentAt && now.getTime() - campaign.sentAt.getTime() > REQUEUE_AFTER_MS) {
      const stuck = await db.emailMessage.findMany({
        where: { campaignId: campaign.id, status: 'QUEUED' },
        select: { id: true },
        take: 5_000,
      });
      await enqueueCampaignMessages(
        tenantId,
        stuck.map((m) => m.id),
      );
    }
  }
}

/**
 * Worker sweep: sends every SCHEDULED campaign whose time has come, and
 * finishes SENDING ones. A campaign that cannot be resolved (e.g. its saved
 * filter was deleted) is marked FAILED rather than retried every minute forever.
 */
export async function sendDueCampaigns(now = new Date()): Promise<number> {
  const rows = await systemClient().tenant.findMany({
    where: { deletedAt: null, status: { in: ['TRIAL', 'ACTIVE'] } },
    select: {
      id: true,
      slug: true,
      name: true,
      timezone: true,
      locale: true,
      currency: true,
      requiresApproval: true,
      ...primaryDomainSelect,
    },
  });
  const tenants: TenantContext[] = rows.map(({ domains, ...tenant }) => ({
    ...tenant,
    primaryHostname: primaryHostnameOf({ domains }),
  }));
  let sent = 0;
  for (const tenant of tenants) {
    try {
      await sweepSendingCampaigns(tenant.id, now);
    } catch (error) {
      logger.error({ err: error, tenantId: tenant.id }, 'sending-campaign sweep failed');
    }
    // Module off: scheduled campaigns wait, and go out once it is switched back on.
    if (!(await isModuleEnabled(tenant, 'campaigns'))) continue;
    const due = await forTenant(tenant.id).emailCampaign.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: now } },
      select: { id: true },
      orderBy: { scheduledAt: 'asc' },
      take: 20,
    });
    for (const { id } of due) {
      const ctx = systemContext(tenant, 'scheduler:campaigns');
      try {
        await withTenantTransaction(tenant.id, (uow) => dispatchCampaignInTx(uow, ctx, id), {
          timeoutMs: 120_000,
        });
        sent++;
      } catch (error) {
        logger.error(
          { err: error, tenantId: tenant.id, campaignId: id },
          'scheduled campaign failed',
        );
        await forTenant(tenant.id).emailCampaign.updateMany({
          where: { id, status: { in: ['SCHEDULED', 'SENDING'] } },
          data: { status: 'FAILED' },
        });
      }
    }
  }
  return sent;
}

function assertEditable(status: string): void {
  if (status === 'SENDING' || status === 'SENT') {
    throw new ConflictError('campaign.already_sent', 'This campaign has already been sent');
  }
}

/** A campaign needs a subject and some visible content before it can go out (or be scheduled). */
function assertSendable(campaign: { subject: string; bodyHtml: string }): void {
  if (!campaign.subject.trim()) {
    throw new ValidationError('The campaign has no subject', [
      { path: 'subject', message: 'required' },
    ]);
  }
  if (isEmptyCampaignHtml(sanitizeCampaignHtml(campaign.bodyHtml))) {
    throw new ValidationError('The campaign has no content', [
      { path: 'bodyHtml', message: 'required' },
    ]);
  }
}

function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!name || !domain) return email;
  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${'*'.repeat(Math.max(name.length - visible.length, 1))}@${domain}`;
}
