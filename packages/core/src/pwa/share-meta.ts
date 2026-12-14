import { summarise, type HeadTag, type ShellHead } from './html';
import { normaliseColor } from './manifest';

/**
 * What a link preview may show about an activity. Built only from activities
 * that are PUBLIC and PUBLISHED (see `pwa-service.ts`); this module trusts its
 * caller on that and never decides visibility itself.
 */
export interface PublicActivityShare {
  id: string;
  title: string;
  description: string | null;
  startsAt: Date;
  timezone: string;
  allDay: boolean;
  locationName: string | null;
  locationAddress: string | null;
}

export interface ShareMetaInput {
  tenantName: string;
  /** `https://club.example.nl`, no trailing slash. */
  baseUrl: string;
  /** Tenant locale, e.g. `nl-NL`. */
  locale: string;
  themeColor: string;
  welcomeText: string | null;
  /** Absolute URL of a raster image, when the association has one. */
  imageUrl: string | null;
  /** True when the image is a wide banner rather than a square logo. */
  imageIsBanner: boolean;
  /** Path the page lives at, e.g. `/activities/<id>`. */
  path: string;
  /** Public activity for this page, or null for the generic association tags. */
  activity: PublicActivityShare | null;
  /** Privacy mode: ask search engines not to index the association's pages. */
  noindex?: boolean;
}

function languageOf(locale: string): 'nl' | 'en' {
  return locale.toLowerCase().startsWith('nl') ? 'nl' : 'en';
}

export function formatShareWhen(activity: PublicActivityShare, locale: string): string {
  const options: Intl.DateTimeFormatOptions = activity.allDay
    ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: activity.timezone }
    : {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: activity.timezone,
      };
  try {
    return new Intl.DateTimeFormat(locale, options).format(activity.startsAt);
  } catch {
    return new Intl.DateTimeFormat('en', options).format(activity.startsAt);
  }
}

const GENERIC = {
  nl: (name: string) => `Activiteiten en lidmaatschap van ${name}.`,
  en: (name: string) => `Activities and membership of ${name}.`,
} as const;

export function buildShareHead(input: ShareMetaInput): ShellHead {
  const lang = languageOf(input.locale);
  const { activity } = input;

  let title = input.tenantName;
  let description = summarise(input.welcomeText, 200) || GENERIC[lang](input.tenantName);

  if (activity) {
    title = `${activity.title} · ${input.tenantName}`;
    const where = [activity.locationName, activity.locationAddress].filter(Boolean).join(', ');
    const lead = [formatShareWhen(activity, input.locale), where].filter(Boolean).join(' · ');
    const about = summarise(activity.description, 160);
    description = about ? `${lead}. ${about}` : lead;
  }

  const url = `${input.baseUrl}${input.path}`;
  const meta = (key: string, value: string, kind: 'name' | 'property' = 'property'): HeadTag => ({
    tag: 'meta',
    attrs: { [kind]: key, content: value },
  });

  const tags: HeadTag[] = [
    meta('description', description, 'name'),
    meta('theme-color', normaliseColor(input.themeColor), 'name'),
    { tag: 'link', attrs: { rel: 'canonical', href: url } },
    meta('og:type', 'website'),
    meta('og:site_name', input.tenantName),
    meta('og:title', title),
    meta('og:description', description),
    meta('og:url', url),
    meta('og:locale', input.locale.replace('-', '_')),
    meta(
      'twitter:card',
      input.imageUrl && input.imageIsBanner ? 'summary_large_image' : 'summary',
      'name',
    ),
    meta('twitter:title', title, 'name'),
    meta('twitter:description', description, 'name'),
  ];
  if (input.imageUrl) {
    tags.push(meta('og:image', input.imageUrl), meta('twitter:image', input.imageUrl, 'name'));
  }
  if (input.noindex) tags.push(meta('robots', 'noindex, nofollow', 'name'));

  return { lang, title, tags };
}
