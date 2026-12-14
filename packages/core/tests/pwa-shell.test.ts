import { describe, expect, it } from 'vitest';
import {
  applyShellHead,
  buildManifest,
  buildShareHead,
  normaliseColor,
  shortName,
} from '../src/pwa';

const INDEX = `<!doctype html><html lang="en"><head><title>Member portal</title>
<meta name="description" content="generic" /><meta name="theme-color" content="#000" />
<link rel="manifest" href="/api/pwa/manifest.webmanifest" /></head><body><div id="root"></div></body></html>`;

const base = {
  tenantName: 'Club "<b>"',
  baseUrl: 'https://club.example.nl',
  locale: 'nl-NL',
  themeColor: '#1d4ed8',
  welcomeText: null,
  imageUrl: null,
  imageIsBanner: false,
  path: '/activities/abc',
};

describe('link-preview shell', () => {
  it('escapes everything it injects', () => {
    const head = buildShareHead({
      ...base,
      activity: {
        id: 'abc',
        title: '"><script>alert(1)</script>',
        description: '<img src=x onerror=alert(1)> hallo',
        startsAt: new Date('2026-11-10T19:00:00Z'),
        timezone: 'Europe/Amsterdam',
        allDay: false,
        locationName: "O'Neil's",
        locationAddress: null,
      },
    });
    const html = applyShellHead(INDEX, head);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('og:title');
    expect(html.match(/name="description"/g)).toHaveLength(1); // template's own tag was replaced
    expect(html).toContain('<html lang="nl"');
  });

  it('without an activity carries only association-level text', () => {
    const html = applyShellHead(INDEX, buildShareHead({ ...base, path: '/', activity: null }));
    expect(html).toContain('og:site_name');
    expect(html).not.toContain('/activities/abc');
  });
});

describe('manifest', () => {
  it('covers the whole site and has the install icons', () => {
    const m = buildManifest({
      name: 'Studievereniging Voorbeeld',
      lang: 'nl',
      themeColor: '#1D4ED8FF',
      iconVersion: 'v1',
    });
    expect(m.scope).toBe('/');
    expect(m.theme_color).toBe('#1d4ed8');
    expect(m.icons.map((i) => i.purpose)).toEqual(['any', 'any', 'maskable']);
    expect(m.short_name.length).toBeLessThanOrEqual(12);
  });
  it('normalises colours and short names', () => {
    expect(normaliseColor('nonsense')).toBe('#1d4ed8');
    expect(normaliseColor('#abc')).toBe('#aabbcc');
    expect(shortName('Roei')).toBe('Roei');
  });
});
