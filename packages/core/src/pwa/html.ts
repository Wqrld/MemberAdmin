/**
 * Server-side rewriting of the SPA's `index.html`.
 *
 * The SPA is client-rendered, so link-preview crawlers (WhatsApp, Slack,
 * iMessage, ...) see the same empty shell for every URL. The API serves that
 * shell with per-page `<head>` tags instead. Everything injected here comes
 * from the database, so every value is escaped: a title like `"><script>` must
 * end up as text, never as markup.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One `<meta>` or `<link>` element. Attribute values are escaped on render. */
export interface HeadTag {
  tag: 'meta' | 'link';
  attrs: Record<string, string>;
}

export function renderTag({ tag, attrs }: HeadTag): string {
  const rendered = Object.entries(attrs)
    .map(([name, value]) => `${name}="${escapeHtml(value)}"`)
    .join(' ');
  return `<${tag} ${rendered} />`;
}

export interface ShellHead {
  /** Document language, e.g. `nl`. */
  lang: string;
  title: string;
  tags: HeadTag[];
}

/**
 * Tags the shell owns. Anything of this kind already in the template is dropped
 * first, so a page never carries two descriptions or two `og:title`s.
 */
const OWNED_TAGS: RegExp[] = [
  /<meta\s+name="description"[^>]*>\s*/gi,
  /<meta\s+name="theme-color"[^>]*>\s*/gi,
  /<meta\s+(?:property|name)="(?:og|twitter):[^"]*"[^>]*>\s*/gi,
  /<link\s+rel="canonical"[^>]*>\s*/gi,
];

/** BCP 47 subset: `nl`, `nl-NL`. Anything else falls back to `en`. */
function safeLang(lang: string): string {
  return /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(lang) ? lang : 'en';
}

export function applyShellHead(indexHtml: string, head: ShellHead): string {
  let html = indexHtml;
  for (const pattern of OWNED_TAGS) html = html.replace(pattern, '');

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(head.title)}</title>`);
  html = html.replace(/<html([^>]*?)\slang="[^"]*"/i, `<html$1 lang="${safeLang(head.lang)}"`);

  const injected = head.tags.map(renderTag).join('\n    ');
  return html.replace(/<\/head>/i, `    ${injected}\n  </head>`);
}

/** Plain text, whitespace collapsed, cut at a word boundary. */
export function summarise(value: string | null | undefined, max = 200): string {
  if (!value) return '';
  const text = value
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_#>`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
