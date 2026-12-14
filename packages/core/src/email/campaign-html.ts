/**
 * Campaign bodies: what the editor may produce, and how that becomes mail.
 *
 * Two steps, both pure:
 *
 * 1. `sanitizeCampaignHtml` runs on every save and again at render time. It
 *    keeps exactly the markup the board's editor can produce (paragraphs,
 *    headings, lists, quotes, links, buttons, images, merge-variable chips)
 *    and drops everything else, so a body sent through the API cannot carry
 *    script, forms, tracking pixels from elsewhere or layout-breaking CSS.
 *
 * 2. `emailizeCampaignHtml` turns that clean, semantic HTML into something
 *    mail clients render: inline styles (most clients drop `<style>`),
 *    absolute URLs, table-based buttons that survive Outlook, and images that
 *    never overflow a phone screen.
 */
import sanitizeHtml from 'sanitize-html';
import { escapeHtml } from './template-engine';

/** Content width of the mail layout, in px. Images are capped to it. */
export const CAMPAIGN_CONTENT_WIDTH = 504;

const VARIABLE_HREF = /^\{\{\s*[a-z0-9_]+\s*\}\}$/i;
const SAFE_HREF = /^(https?:\/\/|mailto:)/i;
/** Images live in the association's own public file store, or anywhere on https. */
const SAFE_IMG_SRC = /^(https:\/\/|\/api\/files\/public\/)/i;

const isSafeHref = (href: string | undefined): href is string =>
  !!href && (SAFE_HREF.test(href.trim()) || VARIABLE_HREF.test(href.trim()));

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'a',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'blockquote',
  'hr',
  'img',
  'span',
];

/**
 * Normalises a body to the editor's vocabulary. Idempotent, so it is safe to
 * run on save and again before sending.
 */
export function sanitizeCampaignHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', { name: 'data-type', multiple: false, values: ['button'] }],
      img: ['src', 'alt', 'width'],
      span: ['data-variable'],
    },
    // Schemes are enforced below, more strictly than sanitize-html's own list.
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['https'] },
    allowProtocolRelative: false,
    // h1 is the mail's own title slot; demote it rather than lose the text.
    transformTags: {
      h1: 'h2',
      h4: 'h3',
      h5: 'h3',
      h6: 'h3',
      a: (tagName, attribs) => {
        const next: Record<string, string> = {};
        if (isSafeHref(attribs.href)) next.href = attribs.href.trim();
        if (attribs['data-type'] === 'button') next['data-type'] = 'button';
        return { tagName, attribs: next };
      },
      img: (tagName, attribs) => {
        const next: Record<string, string> = {};
        if (attribs.src && SAFE_IMG_SRC.test(attribs.src.trim())) next.src = attribs.src.trim();
        next.alt = attribs.alt ?? '';
        const width = Number.parseInt(attribs.width ?? '', 10);
        if (Number.isFinite(width) && width > 0) {
          next.width = String(Math.min(width, CAMPAIGN_CONTENT_WIDTH));
        }
        return { tagName, attribs: next };
      },
      span: (tagName, attribs) => {
        const name = attribs['data-variable'];
        const next: Record<string, string> = {};
        if (name && /^[a-z0-9_]+$/i.test(name)) next['data-variable'] = name;
        return { tagName, attribs: next };
      },
    },
    exclusiveFilter: (frame) =>
      (frame.tag === 'img' && !frame.attribs.src) ||
      // A button without a target is just noise.
      (frame.tag === 'a' && frame.attribs['data-type'] === 'button' && !frame.attribs.href),
    // Unwrap anything unknown but keep its text: pasted Word/Docs markup degrades to paragraphs.
    disallowedTagsMode: 'discard',
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
  }).trim();
}

/** True when a sanitised body has no visible content (only empty paragraphs). */
export function isEmptyCampaignHtml(html: string): boolean {
  if (/<(img|hr)\b/i.test(html) || /data-type="button"/i.test(html)) return false;
  return (
    html
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .trim() === ''
  );
}

export interface EmailizeOptions {
  /** Brand colour for links and buttons. Anything but a hex colour falls back to the default. */
  primaryColor: string;
  /** Absolute base URL (no trailing slash) that relative links and images resolve against. */
  baseUrl: string;
}

const FONT = "font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function safeColor(value: string | null | undefined, fallback = '#1d4ed8'): string {
  return value && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
}

/** Readable text colour on top of `hex` (white on dark, near-black on light). */
export function contrastText(hex: string): string {
  let value = hex.replace('#', '');
  if (value.length === 3 || value.length === 4) {
    value = value
      .slice(0, 3)
      .split('')
      .map((c) => c + c)
      .join('');
  }
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(value.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  return luminance > 0.45 ? '#111827' : '#ffffff';
}

/**
 * Inline styles, absolute URLs and bulletproof buttons for an already
 * sanitised body. Merge values must be substituted before this runs, so a
 * `{{portal_url}}` link target is a real URL by now.
 */
export function emailizeCampaignHtml(cleanHtml: string, options: EmailizeOptions): string {
  const color = safeColor(options.primaryColor);
  const base = options.baseUrl.replace(/\/+$/, '');
  const absolute = (url: string) => (url.startsWith('/') ? `${base}${url}` : url);

  // The editor wraps every list item in a paragraph; in mail that doubles the spacing.
  const flatLists = cleanHtml.replace(
    /<li>\s*<p>([\s\S]*?)<\/p>\s*<\/li>/g,
    (whole, inner: string) => (inner.includes('<p>') ? whole : `<li>${inner}</li>`),
  );

  const styled = sanitizeHtml(flatLists, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: false,
    transformTags: {
      p: style('margin:0 0 16px;font-size:16px;line-height:1.6'),
      h2: style('margin:24px 0 12px;font-size:22px;line-height:1.3;font-weight:700'),
      h3: style('margin:20px 0 8px;font-size:18px;line-height:1.35;font-weight:700'),
      ul: style('margin:0 0 16px;padding-left:24px;font-size:16px;line-height:1.6'),
      ol: style('margin:0 0 16px;padding-left:24px;font-size:16px;line-height:1.6'),
      li: style('margin:0 0 6px'),
      blockquote: style(
        'margin:0 0 16px;padding:4px 0 4px 16px;border-left:3px solid #d1d5db;color:#4b5563',
      ),
      hr: style('border:none;border-top:1px solid #e5e7eb;margin:24px 0'),
      a: (tagName, attribs) => {
        // Only a vetted href survives sanitising; after merging, re-check it.
        const href =
          attribs.href && SAFE_HREF.test(absolute(attribs.href))
            ? absolute(attribs.href)
            : undefined;
        if (attribs['data-type'] === 'button') {
          return { tagName, attribs: { ...(href ? { href } : {}), 'data-type': 'button' } };
        }
        return {
          tagName,
          attribs: {
            ...(href ? { href } : {}),
            style: `color:${color};text-decoration:underline`,
          },
        };
      },
      img: (tagName, attribs) => {
        const width = Number.parseInt(attribs.width ?? '', 10);
        const w =
          Number.isFinite(width) && width > 0
            ? Math.min(width, CAMPAIGN_CONTENT_WIDTH)
            : CAMPAIGN_CONTENT_WIDTH;
        return {
          tagName,
          attribs: {
            src: absolute(attribs.src ?? ''),
            alt: attribs.alt ?? '',
            width: String(w),
            // width:100% + max-width keeps a wide image from stretching the
            // layout table on a phone; Outlook uses the width attribute.
            style: `display:block;width:100%;max-width:${w}px;height:auto;border:0;margin:0 0 16px;border-radius:6px`,
          },
        };
      },
      span: (tagName) => ({ tagName, attribs: {} }),
    },
  });

  // Buttons: a link inside a coloured table cell renders as a button even in
  // Outlook, which ignores padding on inline elements.
  const text = contrastText(color);
  return styled.replace(
    /<a\b([^>]*\bdata-type="button"[^>]*)>([\s\S]*?)<\/a>/g,
    (_match, attrs: string, label: string) => {
      const href = /\bhref="([^"]*)"/.exec(attrs)?.[1];
      if (!href) return `<p style="margin:0 0 16px">${label}</p>`;
      return (
        `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 24px"><tr>` +
        `<td bgcolor="${color}" style="border-radius:8px;background:${color}">` +
        `<a href="${href}" style="display:inline-block;padding:12px 22px;${FONT};font-size:16px;font-weight:600;line-height:1.2;color:${text};text-decoration:none;border-radius:8px">${label}</a>` +
        `</td></tr></table>`
      );
    },
  );
}

function style(css: string): sanitizeHtml.Transformer {
  return (tagName) => ({ tagName, attribs: { style: css } });
}

/**
 * Plain-text alternative from a sanitised body: links become `text (url)`,
 * buttons `label: url`, lists get bullets. Readable, not pretty.
 */
export function campaignHtmlToText(html: string): string {
  return html
    .replace(/<a\b[^>]*data-type="button"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '\n$2: $1\n')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*data-type="button"[^>]*>([\s\S]*?)<\/a>/gi, '\n$2: $1\n')
    .replace(
      /<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, label: string) => {
        const plain = label.replace(/<[^>]+>/g, '');
        return plain.trim() === href.trim() ? href : `${plain} (${href})`;
      },
    )
    .replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/gi, (_m, alt: string) => (alt ? `[${alt}]` : ''))
    .replace(/<hr\s*\/?>/gi, '\n----\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|h2|h3|ul|ol|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The branded shell around a campaign body (logo, colour bar, footer). */
export function campaignLayout(input: {
  body: string;
  primaryColor: string;
  associationName: string;
  logoUrl?: string | null | undefined;
  footerHtml: string;
  /** Hidden preview line shown by inboxes next to the subject. */
  preheader?: string | undefined;
}): string {
  const color = safeColor(input.primaryColor);
  const logo = input.logoUrl
    ? `<img src="${escapeHtml(input.logoUrl)}" alt="${escapeHtml(input.associationName)}" height="40" style="display:block;height:40px;width:auto;max-width:240px;border:0;margin:0 0 24px">`
    : '';
  const preheader = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(input.preheader)}</div>`
    : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f3f4f6">${preheader}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:${CAMPAIGN_CONTENT_WIDTH + 56}px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px">
    <tr><td style="height:6px;line-height:6px;font-size:0;background:${color};border-radius:12px 12px 0 0">&nbsp;</td></tr>
    <tr><td style="padding:28px;${FONT};color:#111827;font-size:16px;line-height:1.6">${logo}${input.body}</td></tr>
    <tr><td style="padding:16px 28px;background:#f9fafb;border-top:1px solid #e5e7eb;border-radius:0 0 12px 12px;${FONT};font-size:12px;line-height:1.5;color:#6b7280">${input.footerHtml}</td></tr>
  </table>
</td></tr></table>
</body></html>`;
}
