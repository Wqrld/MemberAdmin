/**
 * Transactional email templates.
 *
 * Bodies live in code and are rendered by the worker at send time from the
 * variables stored on the `email_messages` row. That keeps personal data out of
 * Redis and means a template fix applies to everything still queued.
 */
import {
  TEMPLATE_DEFINITIONS,
  isSystemTemplateKey,
  templateLocaleFor,
  type SystemTemplateKey,
  type TemplateLocale,
  type TemplateText,
} from './defaults';
import { buildVarMap, escapeHtml, renderPlaceholders } from './template-engine';

export interface TemplateContext {
  tenantName: string;
  primaryColor: string;
  /** Base URL of this association's app, used for links and the footer. */
  appUrl: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
}

type Vars = Record<string, unknown>;

export function layout(
  ctx: TemplateContext,
  heading: string,
  body: string,
  footerExtra = '',
): string {
  return `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#111827">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb">
    <div style="background:${escapeHtml(ctx.primaryColor)};height:6px"></div>
    <div style="padding:28px">
      <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${escapeHtml(heading)}</h1>
      ${body}
    </div>
    <div style="padding:16px 28px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">
      ${escapeHtml(ctx.tenantName)} &middot; <a href="${escapeHtml(ctx.appUrl)}" style="color:#6b7280">${escapeHtml(ctx.appUrl)}</a>${footerExtra}
    </div>
  </div>
</body></html>`;
}

export type EmailTemplateId = SystemTemplateKey;

export interface TemplateOverrides {
  en?: TemplateText | undefined;
  nl?: TemplateText | undefined;
}

/**
 * Renders a system email. `overrides` are the association's own texts (already
 * loaded by the caller); the language falls back to the built-in default when
 * an association has not customised that (key, language) pair.
 */
export function renderTemplate(
  template: EmailTemplateId,
  ctx: TemplateContext,
  vars: Vars,
  options: { locale?: string | null | undefined; overrides?: TemplateOverrides | undefined } = {},
): RenderedEmail {
  const locale: TemplateLocale = templateLocaleFor(
    options.locale ?? (vars.locale as string | undefined),
  );
  const text: TemplateText = options.overrides?.[locale] ?? TEMPLATE_DEFINITIONS[template][locale];
  const map = buildVarMap({
    ...vars,
    association_name: ctx.tenantName,
    portal_url: ctx.appUrl,
    primary_color: ctx.primaryColor,
  });
  return {
    subject: renderPlaceholders(text.subject, map, { html: false }),
    html: layout(
      ctx,
      renderPlaceholders(text.heading || TEMPLATE_DEFINITIONS[template][locale].heading, map, {
        html: false,
      }),
      renderPlaceholders(text.bodyHtml, map, { html: true }),
    ),
  };
}

export function isTemplateId(value: string): value is EmailTemplateId {
  return isSystemTemplateKey(value);
}

/** Footer line with the unsubscribe link, appended to campaign mail. */
export function unsubscribeFooter(url: string, locale: string): string {
  const nl = templateLocaleFor(locale) === 'nl';
  return `<br><a href="${escapeHtml(url)}" style="color:#6b7280">${nl ? 'Afmelden voor nieuwsbrieven' : 'Unsubscribe from newsletters'}</a>`;
}
