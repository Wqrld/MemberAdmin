/**
 * The per-association web app manifest.
 *
 * Served at `/api/pwa/manifest.webmanifest`, so `scope`, `start_url` and `id`
 * are set explicitly: left out, they would default to the manifest's own
 * directory (`/api/pwa/`) and the app would not cover the site.
 */

export interface ManifestInput {
  name: string;
  /** `nl` or `en` (the tenant locale's language). */
  lang: string;
  themeColor: string;
  /** Cache-buster for the icon URLs; changes whenever the logo or colour does. */
  iconVersion: string;
}

export interface WebManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  dir: 'ltr';
  start_url: string;
  scope: string;
  display: 'standalone';
  background_color: string;
  theme_color: string;
  icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
  shortcuts: Array<{ name: string; url: string }>;
}

/** Launchers truncate around 12 characters. */
export function shortName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 12) return trimmed;
  const firstWord = trimmed.split(/\s+/)[0] ?? trimmed;
  return (
    firstWord.length >= 3 && firstWord.length <= 12 ? firstWord : trimmed.slice(0, 12)
  ).trim();
}

/** `#rgb`/`#rrggbb`/`#rrggbbaa` to `#rrggbb`; anything else to the platform default. */
export function normaliseColor(value: string | null | undefined, fallback = '#1d4ed8'): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value ?? '');
  if (!match) return fallback;
  const hex = match[1]!;
  if (hex.length === 3) {
    return `#${[...hex].map((c) => c + c).join('')}`.toLowerCase();
  }
  return `#${hex.slice(0, 6)}`.toLowerCase();
}

const COPY = {
  nl: {
    description: (name: string) => `Activiteiten en lidmaatschap van ${name}.`,
    agenda: 'Agenda',
  },
  en: { description: (name: string) => `Activities and membership of ${name}.`, agenda: 'Agenda' },
} as const;

export function buildManifest(input: ManifestInput): WebManifest {
  const lang = input.lang === 'nl' ? 'nl' : 'en';
  const icon = (file: string, sizes: string, purpose: string) => ({
    src: `/api/pwa/icon/${file}.png?v=${encodeURIComponent(input.iconVersion)}`,
    sizes,
    type: 'image/png',
    purpose,
  });
  return {
    id: '/',
    name: input.name,
    short_name: shortName(input.name),
    description: COPY[lang].description(input.name),
    lang,
    dir: 'ltr',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    // The app has no dark theme yet (see theme-provider), so the splash is light.
    background_color: '#ffffff',
    theme_color: normaliseColor(input.themeColor),
    icons: [
      icon('192', '192x192', 'any'),
      icon('512', '512x512', 'any'),
      icon('maskable-512', '512x512', 'maskable'),
    ],
    shortcuts: [{ name: COPY[lang].agenda, url: '/agenda?source=shortcut' }],
  };
}
