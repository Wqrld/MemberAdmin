import {
  PERMISSIONS,
  isModuleAvailable,
  type Release,
  type EmailTemplatePreview,
  type EmailTemplateText,
  type EmailTemplateView,
  type PutEmailTemplateInput,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import type { ServiceContext } from '../context';
import {
  GLOBAL_TEMPLATE_VARIABLES,
  TEMPLATE_DEFINITIONS,
  TEMPLATE_LOCALES,
  TEMPLATE_MODULES,
  isSystemTemplateKey,
  type SystemTemplateKey,
  type TemplateLocale,
} from '../email/defaults';
import { findPlaceholders } from '../email/template-engine';
import { renderTemplate, type TemplateOverrides } from '../email/templates';
import { NotFoundError, ValidationError } from '../errors';
import { recordAudit } from './audit-service';
import { releaseOf } from './module-service';

/** Whether production mode shows this template (its module, if any, is available). */
function isTemplateAvailable(key: SystemTemplateKey, release: Release): boolean {
  const module = TEMPLATE_MODULES[key];
  return !module || isModuleAvailable(module, release);
}

/** A template of a hidden module answers 404, as if it did not exist. */
async function definition(ctx: ServiceContext, key: string) {
  if (!isSystemTemplateKey(key) || !isTemplateAvailable(key, await releaseOf(ctx.tenant))) {
    throw new NotFoundError('Email template');
  }
  return { key, def: TEMPLATE_DEFINITIONS[key] };
}

/** Overrides of one association, keyed by template, for the worker. */
export async function loadTemplateOverrides(
  tenantId: string,
  key: string,
): Promise<TemplateOverrides> {
  const rows = await forTenant(tenantId).emailTemplateOverride.findMany({ where: { key } });
  const out: TemplateOverrides = {};
  for (const row of rows) {
    out[row.locale as TemplateLocale] = {
      subject: row.subject,
      heading: row.heading ?? '',
      bodyHtml: row.bodyHtml,
    };
  }
  return out;
}

function toView(
  key: SystemTemplateKey,
  rows: Array<{
    locale: string;
    subject: string;
    heading: string | null;
    bodyHtml: string;
    updatedAt: Date;
  }>,
): EmailTemplateView {
  const def = TEMPLATE_DEFINITIONS[key];
  const locales = {} as EmailTemplateView['locales'];
  for (const locale of TEMPLATE_LOCALES) {
    const row = rows.find((r) => r.locale === locale);
    locales[locale] = {
      default: def[locale],
      override: row
        ? {
            subject: row.subject,
            heading: row.heading ?? '',
            bodyHtml: row.bodyHtml,
            updatedAt: row.updatedAt.toISOString(),
          }
        : null,
    };
  }
  return {
    key,
    name: def.name,
    description: def.description,
    variables: [...def.variables, ...GLOBAL_TEMPLATE_VARIABLES],
    locales,
  };
}

export async function listEmailTemplates(
  ctx: ServiceContext,
): Promise<{ items: EmailTemplateView[] }> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const rows = await forTenant(ctx.tenant.id).emailTemplateOverride.findMany();
  const release = await releaseOf(ctx.tenant);
  return {
    items: (Object.keys(TEMPLATE_DEFINITIONS) as SystemTemplateKey[])
      .filter((key) => isTemplateAvailable(key, release))
      .map((key) =>
        toView(
          key,
          rows.filter((r) => r.key === key),
        ),
      ),
  };
}

export async function getEmailTemplate(
  ctx: ServiceContext,
  key: string,
): Promise<EmailTemplateView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const d = await definition(ctx, key);
  const rows = await forTenant(ctx.tenant.id).emailTemplateOverride.findMany({ where: { key } });
  return toView(d.key, rows);
}

function assertKnownVariables(
  key: SystemTemplateKey,
  texts: Array<string | null | undefined>,
): void {
  const allowed = new Set([
    ...TEMPLATE_DEFINITIONS[key].variables.map((v) => v.name),
    ...GLOBAL_TEMPLATE_VARIABLES.map((v) => v.name),
  ]);
  const unknown = findPlaceholders(texts.filter(Boolean).join('\n')).filter((n) => !allowed.has(n));
  if (unknown.length > 0) {
    throw new ValidationError(
      'Unknown placeholders in the template',
      unknown.map((name) => ({ path: name, message: 'unknown_variable' })),
    );
  }
}

export async function putEmailTemplate(
  ctx: ServiceContext,
  key: string,
  input: PutEmailTemplateInput,
): Promise<EmailTemplateView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const d = await definition(ctx, key);
  if (/<\s*script|javascript:|\son[a-z]+\s*=/i.test(input.bodyHtml)) {
    throw new ValidationError('Scripts and event handlers are not allowed in email', [
      { path: 'bodyHtml', message: 'unsafe_html' },
    ]);
  }
  assertKnownVariables(d.key, [input.subject, input.heading, input.bodyHtml]);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.emailTemplateOverride.upsert({
      where: { tenantId_key_locale: { tenantId: ctx.tenant.id, key, locale: input.locale } },
      create: {
        tenantId: ctx.tenant.id,
        key,
        locale: input.locale,
        subject: input.subject,
        heading: input.heading ?? null,
        bodyHtml: input.bodyHtml,
        updatedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
      update: {
        subject: input.subject,
        heading: input.heading ?? null,
        bodyHtml: input.bodyHtml,
        updatedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'email_template.updated',
      entityType: 'EmailTemplate',
      after: { key, locale: input.locale },
    });
  });
  return getEmailTemplate(ctx, key);
}

/** Back to the built-in text, for one language or both. */
export async function deleteEmailTemplate(
  ctx: ServiceContext,
  key: string,
  locale?: TemplateLocale,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await definition(ctx, key);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.emailTemplateOverride.deleteMany({
      where: { key, ...(locale ? { locale } : {}) },
    });
    await recordAudit(uow, ctx, {
      action: 'email_template.reset',
      entityType: 'EmailTemplate',
      after: { key, locale: locale ?? 'all' },
    });
  });
}

/** Sample values so an editor can see the result without sending anything. */
function sampleVars(key: SystemTemplateKey, ctx: ServiceContext): Record<string, unknown> {
  const samples: Record<string, unknown> = {
    first_name: 'Anna',
    title: 'Thursday training',
    when_text: 'Thursday 12 November, 19:30',
    location: 'Sports hall',
    url: tenantUrl(loadEnv(), ctx.tenant, '/example'),
    pay_url: tenantUrl(loadEnv(), ctx.tenant, '/example'),
    expires_in_minutes: 15,
    expires_in_days: 14,
    amount: '€ 45,00',
    amount_due: '€ 45,00',
    description: 'Membership 2026',
    due_text: '1 December 2026',
    due_date: '1 December 2026',
    end_date: '31 December 2026',
    approved: true,
    note: '',
    reason: '',
    number: '2026-0001',
    direct_debit: false,
    creditor_name: ctx.tenant.name,
    creditor_id: 'NL00ZZZ000000000000',
    iban: 'NL12 **** 0123',
    reference: 'M-0001',
    inviter_name: 'The board',
    role_names: 'Board member',
  };
  return Object.fromEntries(
    TEMPLATE_DEFINITIONS[key].variables.map((v) => [v.name, samples[v.name] ?? `[${v.name}]`]),
  );
}

export async function previewEmailTemplate(
  ctx: ServiceContext,
  key: string,
  input: {
    locale: TemplateLocale;
    subject?: string | undefined;
    heading?: string | null | undefined;
    bodyHtml?: string | undefined;
  },
): Promise<EmailTemplatePreview> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const d = await definition(ctx, key);
  const row = await forTenant(ctx.tenant.id).emailTemplateOverride.findUnique({
    where: { tenantId_key_locale: { tenantId: ctx.tenant.id, key, locale: input.locale } },
  });
  const current: EmailTemplateText = row
    ? { subject: row.subject, heading: row.heading ?? '', bodyHtml: row.bodyHtml }
    : TEMPLATE_DEFINITIONS[d.key][input.locale];
  const text: EmailTemplateText = {
    subject: input.subject ?? current.subject,
    heading: input.heading ?? current.heading,
    bodyHtml: input.bodyHtml ?? current.bodyHtml,
  };
  const branding = await forTenant(ctx.tenant.id).tenantBranding.findUnique({
    where: { tenantId: ctx.tenant.id },
    select: { primaryColor: true },
  });
  const tctx = {
    tenantName: ctx.tenant.name,
    primaryColor: branding?.primaryColor ?? '#1d4ed8',
    appUrl: tenantUrl(loadEnv(), ctx.tenant),
  };
  return renderTemplate(d.key, tctx, sampleVars(d.key, ctx), {
    locale: input.locale,
    overrides: { [input.locale]: text },
  });
}
