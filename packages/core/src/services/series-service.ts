import { PERMISSIONS, type CreateActivitySeriesInput } from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { logger } from '../observability/logger';
import { slugify } from './activity-service';
import { recordAudit } from './audit-service';
import { expandOccurrences, parseRrule } from './recurrence';

/**
 * How far ahead occurrences are materialised. A rolling window keeps the
 * activities table proportional to what people can actually sign up for, while
 * still letting the board edit or cancel a single training.
 */
const HORIZON_DAYS = 120;

export async function createSeries(
  ctx: ServiceContext,
  input: CreateActivitySeriesInput,
): Promise<{ seriesId: string; created: number }> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);
  parseRrule(input.rrule); // fail fast on an unsupported rule
  if (input.visibility === 'RESTRICTED' && (input.audiences ?? []).length === 0) {
    throw new ValidationError('Restricted activities need at least one audience', [
      { path: 'audiences', message: 'required' },
    ]);
  }
  if (input.requiresPayment && !input.priceCents) {
    throw new ValidationError('A paid activity needs a price', [
      { path: 'priceCents', message: 'required' },
    ]);
  }
  // Windows are stored as minutes before each occurrence's start.
  const minutesBefore = (date: Date | null | undefined): number | null =>
    date ? Math.max(0, Math.round((input.startsAt.getTime() - date.getTime()) / 60_000)) : null;

  const seriesId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const series = await uow.tx.activitySeries.create({
      data: {
        tenantId: ctx.tenant.id,
        title: input.title,
        description: input.description ?? null,
        rrule: input.rrule,
        timezone: input.timezone,
        startsAt: input.startsAt,
        durationMinutes: input.durationMinutes,
        until: input.until ?? null,
        locationName: input.locationName ?? null,
        locationAddress: input.locationAddress ?? null,
        capacity: input.capacity ?? null,
        priceCents: input.priceCents ?? null,
        waitlistEnabled: input.waitlistEnabled,
        visibility: input.visibility,
        committeeId: input.committeeId ?? null,
        teamId: input.teamId ?? null,
        category: input.category ?? null,
        requiresPayment: input.requiresPayment,
        collectAvailability: input.collectAvailability,
        signupOpensMinutesBefore: minutesBefore(input.signupOpensAt),
        signupClosesMinutesBefore: minutesBefore(input.signupClosesAt),
        cancellationMinutesBefore: minutesBefore(input.cancellationDeadline),
        initialStatus: input.status,
        audiences: (input.audiences ?? []) as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    await recordAudit(uow, ctx, {
      action: 'activity_series.created',
      entityType: 'ActivitySeries',
      entityId: series.id,
      after: { title: input.title, rrule: input.rrule, status: input.status },
    });
    return series.id;
  });

  const { created } = await materialiseSeries(ctx, seriesId);
  return { seriesId, created };
}

/**
 * Generates the concrete activities for a series up to the horizon.
 *
 * Idempotent: occurrences already materialised are skipped by
 * (tenant, slug, startsAt), so the scheduled job can run as often as it likes
 * and a manually deleted occurrence is not silently resurrected within the
 * already-generated window.
 */
export async function materialiseSeries(
  ctx: ServiceContext,
  seriesId: string,
  horizonDays = HORIZON_DAYS,
): Promise<{ created: number }> {
  const db = forTenant(ctx.tenant.id);
  const series = await db.activitySeries.findUnique({
    where: { id: seriesId },
    select: {
      id: true,
      title: true,
      description: true,
      rrule: true,
      timezone: true,
      startsAt: true,
      durationMinutes: true,
      until: true,
      generatedUntil: true,
      locationName: true,
      locationAddress: true,
      capacity: true,
      priceCents: true,
      waitlistEnabled: true,
      visibility: true,
      committeeId: true,
      teamId: true,
      category: true,
      requiresPayment: true,
      collectAvailability: true,
      signupOpensMinutesBefore: true,
      signupClosesMinutesBefore: true,
      cancellationMinutesBefore: true,
      initialStatus: true,
      audiences: true,
      archivedAt: true,
    },
  });
  if (!series) throw new NotFoundError('Activity series');
  if (series.archivedAt) return { created: 0 };

  const horizon = new Date(Date.now() + horizonDays * 86_400_000);
  const occurrences = expandOccurrences({
    rrule: series.rrule,
    start: series.startsAt,
    timezone: series.timezone,
    horizon: series.until && series.until < horizon ? series.until : horizon,
    after: series.generatedUntil ?? undefined,
  });
  if (occurrences.length === 0) return { created: 0 };

  const slug = slugify(series.title);

  const audiences = (series.audiences ?? []) as Array<{
    kind: 'GROUP' | 'COMMITTEE' | 'ROLE';
    id: string;
  }>;
  const before = (start: Date, minutes: number | null) =>
    minutes === null ? null : new Date(start.getTime() - minutes * 60_000);
  const published = series.initialStatus === 'PUBLISHED';

  const created = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const rows = await uow.tx.activity.createManyAndReturn({
      data: occurrences.map((startsAt) => ({
        tenantId: ctx.tenant.id,
        seriesId: series.id,
        status: series.initialStatus,
        title: series.title,
        slug,
        description: series.description,
        category: series.category,
        startsAt,
        endsAt: new Date(startsAt.getTime() + series.durationMinutes * 60_000),
        timezone: series.timezone,
        locationName: series.locationName,
        locationAddress: series.locationAddress,
        capacity: series.capacity,
        priceCents: series.priceCents,
        requiresPayment: series.requiresPayment || (series.priceCents ?? 0) > 0,
        collectAvailability: series.collectAvailability,
        signupOpensAt: before(startsAt, series.signupOpensMinutesBefore),
        signupClosesAt: before(startsAt, series.signupClosesMinutesBefore),
        cancellationDeadline: before(startsAt, series.cancellationMinutesBefore),
        waitlistEnabled: series.waitlistEnabled,
        visibility: series.visibility,
        committeeId: series.committeeId,
        teamId: series.teamId,
        currency: ctx.tenant.currency,
        publishedAt: published ? new Date() : null,
      })),
      skipDuplicates: true,
      select: { id: true },
    });

    if (audiences.length > 0 && rows.length > 0) {
      await uow.tx.activityAudience.createMany({
        data: rows.flatMap((row) =>
          audiences.map((audience) => ({
            tenantId: ctx.tenant.id,
            activityId: row.id,
            kind: audience.kind,
            groupId: audience.kind === 'GROUP' ? audience.id : null,
            committeeId: audience.kind === 'COMMITTEE' ? audience.id : null,
            roleId: audience.kind === 'ROLE' ? audience.id : null,
          })),
        ),
      });
    }

    await uow.tx.activitySeries.update({
      where: { id: series.id },
      data: { generatedUntil: occurrences.at(-1) },
    });
    return rows.length;
  });

  logger.info({ seriesId, created }, 'materialised activity series');
  return { created };
}

/** Bulk scheduling: several explicit occurrences sharing one template. */
export async function bulkCreateActivities(
  ctx: ServiceContext,
  template: Record<string, unknown> & { title: string },
  occurrences: Array<{ startsAt: Date; endsAt: Date }>,
): Promise<{ created: number }> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);
  const slug = slugify(template.title);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const result = await uow.tx.activity.createMany({
      data: occurrences.map((occurrence) => ({
        ...(template as object),
        tenantId: ctx.tenant.id,
        slug,
        currency: ctx.tenant.currency,
        startsAt: occurrence.startsAt,
        endsAt: occurrence.endsAt,
        createdByMemberId: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      })) as never,
      skipDuplicates: true,
    });

    await recordAudit(uow, ctx, {
      action: 'activity.bulk_created',
      entityType: 'Activity',
      after: { title: template.title, count: result.count },
    });
    return { created: result.count };
  });
}

/** Called by the scheduler for every series whose horizon is running out. */
export async function seriesNeedingMaterialisation(tenantId: string): Promise<string[]> {
  const cutoff = new Date(Date.now() + (HORIZON_DAYS / 2) * 86_400_000);
  const rows = await forTenant(tenantId).activitySeries.findMany({
    where: {
      archivedAt: null,
      OR: [{ generatedUntil: null }, { generatedUntil: { lt: cutoff } }],
    },
    select: { id: true },
    take: 200,
  });
  return rows.map((row) => row.id);
}
