import { createHash } from 'node:crypto';
import { forTenant } from '@memberadmin/database';
import { loadEnv, tenantBaseUrl } from '../config/env';
import { ANONYMOUS_ACTOR, type ServiceContext, type TenantContext } from '../context';
import { ports } from '../ports';
import { visibilityFilter } from '../services/activity-service';
import { loadPrivacyMode } from '../services/privacy-service';
import { applyShellHead } from './html';
import { renderIcon, type IconVariant } from './icons';
import { buildManifest, normaliseColor, type WebManifest } from './manifest';
import { buildShareHead, type PublicActivityShare } from './share-meta';

/**
 * Everything the browser needs before the SPA runs: the web app manifest, app
 * icons and server-rendered `<head>` tags for link previews.
 *
 * All of it is served WITHOUT a session. That is deliberate: previews are fetched
 * by crawlers, and a response that varied by cookie could leak a members-only
 * activity to whoever shared the link while signed in.
 */

const RASTER_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const ANONYMOUS = (tenant: TenantContext): ServiceContext => ({
  tenant,
  actor: ANONYMOUS_ACTOR,
  requestId: 'pwa',
});

interface BrandingRow {
  primaryColor: string;
  welcomeText: string | null;
  updatedAt: Date;
  logo: { storageKey: string; contentType: string } | null;
  banner: { storageKey: string; contentType: string } | null;
}

async function loadBranding(tenant: TenantContext): Promise<BrandingRow> {
  const row = await forTenant(tenant.id).tenantBranding.findUnique({
    where: { tenantId: tenant.id },
    select: {
      primaryColor: true,
      welcomeText: true,
      updatedAt: true,
      logoFile: {
        select: { storageKey: true, contentType: true, isPublic: true, deletedAt: true },
      },
      bannerFile: {
        select: { storageKey: true, contentType: true, isPublic: true, deletedAt: true },
      },
    },
  });
  // Only public, live files may leave the building (a private file's URL would 403 anyway).
  const usable = <T extends { isPublic: boolean; deletedAt: Date | null }>(
    file: T | null | undefined,
  ) => (file && file.isPublic && !file.deletedAt ? file : null);
  return {
    primaryColor: normaliseColor(row?.primaryColor),
    welcomeText: row?.welcomeText ?? null,
    updatedAt: row?.updatedAt ?? new Date(0),
    logo: usable(row?.logoFile),
    banner: usable(row?.bannerFile),
  };
}

/** Changes whenever the logo or colour does, so icon URLs can be cached for long. */
function brandingVersion(branding: BrandingRow): string {
  return createHash('sha1')
    .update(
      `${branding.updatedAt.toISOString()}|${branding.primaryColor}|${branding.logo?.storageKey ?? ''}`,
    )
    .digest('base64url')
    .slice(0, 10);
}

export async function getManifest(tenant: TenantContext): Promise<WebManifest> {
  const branding = await loadBranding(tenant);
  return buildManifest({
    name: tenant.name,
    lang: tenant.locale.toLowerCase().startsWith('nl') ? 'nl' : 'en',
    themeColor: branding.primaryColor,
    iconVersion: brandingVersion(branding),
  });
}

export async function getAppIcon(
  tenant: TenantContext,
  variant: IconVariant,
): Promise<{ png: Buffer; etag: string }> {
  const branding = await loadBranding(tenant);
  let logo: Buffer | null = null;
  if (branding.logo) {
    try {
      logo = await ports.storage().get(branding.logo.storageKey);
    } catch {
      logo = null; // missing file: the generated icon is better than a broken install
    }
  }
  const png = await renderIcon({ variant, primaryColor: branding.primaryColor, logo });
  return { png, etag: `"${variant}-${brandingVersion(branding)}"` };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The one activity a preview may describe: published, PUBLIC, not a team
 * session. Visibility comes from `visibilityFilter` for an anonymous caller, so
 * this cannot drift from what `/activities` shows to a logged-out visitor.
 */
export async function loadPublicActivityShare(
  tenant: TenantContext,
  activityId: string,
): Promise<PublicActivityShare | null> {
  if (!UUID.test(activityId)) return null;
  const filter = await visibilityFilter(ANONYMOUS(tenant));
  const activity = await forTenant(tenant.id).activity.findFirst({
    where: { id: activityId, teamId: null, ...filter },
    select: {
      id: true,
      title: true,
      description: true,
      startsAt: true,
      timezone: true,
      allDay: true,
      locationName: true,
      locationAddress: true,
    },
  });
  return activity;
}

export type ShellRoute =
  { kind: 'home' } | { kind: 'activities' } | { kind: 'activity'; id: string };

/** Absolute URL of the preview image, or null. Banner beats logo (wide card). */
function previewImage(
  tenant: TenantContext,
  branding: BrandingRow,
): { url: string; isBanner: boolean } | null {
  const file = [
    branding.banner && { ...branding.banner, isBanner: true },
    branding.logo && { ...branding.logo, isBanner: false },
  ].find((f) => f && RASTER_TYPES.has(f.contentType));
  if (!file) return null;
  const base = tenantBaseUrl(loadEnv(), tenant);
  return {
    url: new URL(ports.storage().publicUrl(file.storageKey), `${base}/`).toString(),
    isBanner: file.isBanner,
  };
}

/**
 * The SPA's `index.html` with this page's `<head>` tags. Anything that is not a
 * public, published activity yields the generic association tags: the response
 * for a draft, a members-only activity and an unknown id must be identical.
 */
export async function renderShell(
  tenant: TenantContext,
  route: ShellRoute,
  indexHtml: string,
): Promise<string> {
  const [branding, privacy] = await Promise.all([loadBranding(tenant), loadPrivacyMode(tenant.id)]);
  const activity =
    route.kind === 'activity' ? await loadPublicActivityShare(tenant, route.id) : null;
  const image = previewImage(tenant, branding);

  const path =
    route.kind === 'home'
      ? '/'
      : route.kind === 'activities'
        ? '/activities'
        : `/activities/${activity?.id ?? ''}`;

  const head = buildShareHead({
    tenantName: tenant.name,
    baseUrl: tenantBaseUrl(loadEnv(), tenant),
    locale: tenant.locale,
    themeColor: branding.primaryColor,
    welcomeText: branding.welcomeText,
    imageUrl: image?.url ?? null,
    imageIsBanner: image?.isBanner ?? false,
    // An unavailable activity previews as the association's home, not as its own URL.
    path: route.kind === 'activity' && !activity ? '/' : path,
    activity,
    noindex: privacy.enabled,
  });
  return applyShellHead(indexHtml, head);
}
