import type {
  CalendarLinksView,
  CalendarLinkScope,
  CalendarLinkView,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import type { ServiceContext, TenantContext } from '../context';
import { ForbiddenError, NotFoundError } from '../errors';
import { decryptSecret, encryptSecret, generateToken, hashToken } from '../security/crypto';
import { visibilityFilter } from './activity-service';
import { recordAudit } from './audit-service';

/**
 * Calendar links.
 *
 * Every member has two fixed ICS links: "mine" (their signups) and "all" (every
 * published activity). The URL carries its own secret token rather than relying
 * on the session cookie: calendar clients poll it from outside the browser. The
 * token is separate from the login credential, and resetting a link replaces
 * it, so handing a URL to a phone is not handing over the account.
 *
 * The token is stored hashed (feed lookup) and encrypted (so the page can show
 * the link again instead of making members create a new one each time).
 */
const SCOPES: readonly CalendarLinkScope[] = ['mine', 'all'];

function ownMemberId(ctx: ServiceContext): string {
  if (ctx.actor.type !== 'MEMBER') throw new ForbiddenError('Sign in to manage your calendar');
  return ctx.actor.memberId;
}

function linkUrl(ctx: ServiceContext, token: string): string {
  return tenantUrl(loadEnv(), ctx.tenant, `/api/calendar/${token}.ics`);
}

function newToken(): { token: string; tokenHash: string; tokenEncrypted: Uint8Array<ArrayBuffer> } {
  const token = generateToken();
  return {
    token,
    tokenHash: hashToken(token),
    tokenEncrypted: new Uint8Array(encryptSecret(token, loadEnv().ENCRYPTION_KEY)),
  };
}

/** Both links, created on first use. */
export async function getOwnCalendarLinks(ctx: ServiceContext): Promise<CalendarLinksView> {
  const memberId = ownMemberId(ctx);
  const read = () =>
    forTenant(ctx.tenant.id).calendarSubscription.findMany({ where: { memberId } });

  let rows = await read();
  if (rows.length < SCOPES.length) {
    const missing = SCOPES.filter((scope) => !rows.some((r) => r.includeAll === (scope === 'all')));
    await withTenantTransaction(ctx.tenant.id, async (uow) => {
      await uow.tx.calendarSubscription.createMany({
        data: missing.map((scope) => {
          const { tokenHash, tokenEncrypted } = newToken();
          return {
            tenantId: ctx.tenant.id,
            memberId,
            includeAll: scope === 'all',
            tokenHash,
            tokenEncrypted,
          };
        }),
        skipDuplicates: true, // a second tab raced us: keep the winner's token
      });
    });
    rows = await read();
  }

  const key = loadEnv().ENCRYPTION_KEY;
  const view = (all: boolean): CalendarLinkView => {
    const row = rows.find((r) => r.includeAll === all);
    if (!row) throw new NotFoundError('Calendar link');
    return {
      url: linkUrl(ctx, decryptSecret(Buffer.from(row.tokenEncrypted), key)),
      lastAccessedAt: row.lastAccessedAt?.toISOString() ?? null,
    };
  };
  return { mine: view(false), all: view(true) };
}

/** Replace one link's token. The old URL stops working immediately. */
export async function resetOwnCalendarLink(
  ctx: ServiceContext,
  scope: CalendarLinkScope,
): Promise<CalendarLinkView> {
  const memberId = ownMemberId(ctx);
  const includeAll = scope === 'all';
  const { token, tokenHash, tokenEncrypted } = newToken();

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.calendarSubscription.upsert({
      where: {
        tenantId_memberId_includeAll: { tenantId: ctx.tenant.id, memberId, includeAll },
      },
      create: { tenantId: ctx.tenant.id, memberId, includeAll, tokenHash, tokenEncrypted },
      update: { tokenHash, tokenEncrypted, lastAccessedAt: null },
    });
    await recordAudit(uow, ctx, {
      action: 'calendar.link_reset',
      entityType: 'Member',
      entityId: memberId,
      after: { scope },
    });
  });

  return { url: linkUrl(ctx, token), lastAccessedAt: null };
}

/** Window kept in the feed. Calendar clients do not need last season. */
const PAST_DAYS = 60;
const FUTURE_DAYS = 365;

export async function renderCalendarFeed(tenant: TenantContext, token: string): Promise<string> {
  const db = forTenant(tenant.id);
  const subscription = await db.calendarSubscription.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, memberId: true, includeAll: true },
  });
  if (!subscription) throw new NotFoundError('Calendar', 'unknown_feed');

  const from = new Date(Date.now() - PAST_DAYS * 86_400_000);
  const to = new Date(Date.now() + FUTURE_DAYS * 86_400_000);

  const activities = await db.activity.findMany({
    where: {
      status: { in: ['PUBLISHED', 'CANCELLED', 'COMPLETED'] },
      startsAt: { gte: from, lte: to },
      ...(subscription.includeAll
        ? {}
        : {
            signups: {
              some: {
                memberId: subscription.memberId,
                status: { in: ['REGISTERED', 'WAITLISTED', 'ATTENDED'] },
              },
            },
          }),
    },
    orderBy: { startsAt: 'asc' },
    select: ACTIVITY_SELECT,
  });

  // Best effort: the feed is served on a hot path and a failed bookkeeping
  // update should not cost the member their calendar.
  await db.calendarSubscription
    .update({ where: { id: subscription.id }, data: { lastAccessedAt: new Date() } })
    .catch(() => undefined);

  return buildIcs(tenant, activities);
}

interface IcsActivity {
  id: string;
  title: string;
  description: string | null;
  startsAt: Date;
  endsAt: Date;
  locationName: string | null;
  locationAddress: string | null;
  status: string;
  updatedAt: Date;
  createdAt: Date;
}

/** What an .ics file needs to know about the association. */
export type IcsTenant = Pick<
  TenantContext,
  'id' | 'slug' | 'name' | 'timezone' | 'primaryHostname'
>;

const ACTIVITY_SELECT = {
  id: true,
  title: true,
  description: true,
  startsAt: true,
  endsAt: true,
  locationName: true,
  locationAddress: true,
  status: true,
  updatedAt: true,
  createdAt: true,
} as const;

/**
 * One activity as a calendar file, for the "Add to calendar" menu and the
 * confirmation email. Visibility follows the caller (`visibilityFilter`): an
 * anonymous visitor gets public activities only, like the activity page itself.
 */
export async function renderActivityIcs(
  ctx: ServiceContext,
  activityId: string,
): Promise<{ filename: string; body: string }> {
  const activity = await forTenant(ctx.tenant.id).activity.findFirst({
    where: { id: activityId, ...(await visibilityFilter(ctx)) },
    select: ACTIVITY_SELECT,
  });
  if (!activity) throw new NotFoundError('Activity');
  return { filename: icsFilename(activity.title), body: buildIcs(ctx.tenant, [activity]) };
}

/**
 * Same file without a caller, for mail sent on a member's behalf (they just
 * signed up, so they may see it). Never expose this on a route.
 */
export async function renderActivityIcsForMail(
  tenant: IcsTenant,
  activityId: string,
): Promise<{ filename: string; body: string }> {
  const activity = await forTenant(tenant.id).activity.findFirst({
    where: { id: activityId },
    select: ACTIVITY_SELECT,
  });
  if (!activity) throw new NotFoundError('Activity');
  return { filename: icsFilename(activity.title), body: buildIcs(tenant, [activity]) };
}

function icsFilename(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'activity'}.ics`;
}

function buildIcs(tenant: IcsTenant, activities: IcsActivity[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MemberAdmin//NL',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(tenant.name)}`,
    `X-WR-TIMEZONE:${tenant.timezone}`,
    // Tell clients how often to poll; without it some refresh once a day.
    'REFRESH-INTERVAL;VALUE=DURATION:PT4H',
    'X-PUBLISHED-TTL:PT4H',
  ];

  for (const activity of activities) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${activity.id}@${tenant.slug}.memberadmin`,
      `DTSTAMP:${toIcsDate(activity.updatedAt)}`,
      `DTSTART:${toIcsDate(activity.startsAt)}`,
      `DTEND:${toIcsDate(activity.endsAt)}`,
      `SUMMARY:${escapeIcs(activity.title)}`,
      `STATUS:${activity.status === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED'}`,
      // Bumping the sequence on every edit is what makes clients update an
      // event they have already imported instead of ignoring it.
      `SEQUENCE:${Math.floor((activity.updatedAt.getTime() - activity.createdAt.getTime()) / 1000)}`,
    );
    lines.push(`URL:${tenantUrl(loadEnv(), tenant, `/activities/${activity.id}`)}`);
    if (activity.description) {
      lines.push(`DESCRIPTION:${escapeIcs(stripHtml(activity.description))}`);
    }
    const location = [activity.locationName, activity.locationAddress].filter(Boolean).join(', ');
    if (location) lines.push(`LOCATION:${escapeIcs(location)}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n');
}

function toIcsDate(date: Date): string {
  return `${date.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

function escapeIcs(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
}

/** RFC 5545 caps lines at 75 octets; continuations start with a space. */
function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  if (rest) parts.push(` ${rest}`);
  return parts.join('\r\n');
}
