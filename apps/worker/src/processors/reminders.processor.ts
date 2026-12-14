import {
  REAL_TENANT_WHERE,
  formatWhen,
  isModuleEnabled,
  loadEnv,
  logger,
  primaryDomainSelect,
  primaryHostnameOf,
  queueEmail,
  processUnpaidDues,
  queuePaymentReminders,
  systemContext,
  tenantUrl,
  type JobPayloads,
  type TenantContext,
} from '@memberadmin/core';
import { forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';

async function tenantContext(tenantId: string): Promise<TenantContext> {
  const row = await systemClient().tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: {
      id: true,
      slug: true,
      name: true,
      timezone: true,
      locale: true,
      currency: true,
      requiresApproval: true,
      ...primaryDomainSelect,
    },
  });
  const { domains: _domains, ...tenant } = row;
  return { ...tenant, primaryHostname: primaryHostnameOf(row) };
}

/**
 * Reminds everyone registered for an activity that it is coming up.
 *
 * Scheduled with a deterministic job id (`activity-reminder:<id>`) when the
 * activity is published, so rescheduling replaces rather than duplicates it.
 */
export async function processActivityReminder(
  payload: Extract<JobPayloads['reminders'], { kind: 'activity' }>,
): Promise<void> {
  const tenant = await tenantContext(payload.tenantId);
  if (!(await isModuleEnabled(tenant, 'activities'))) return;
  const ctx = systemContext(tenant, `reminder:${payload.activityId}`);
  const db = forTenant(tenant.id);

  const activity = await db.activity.findUnique({
    where: { id: payload.activityId },
    select: {
      id: true,
      title: true,
      startsAt: true,
      status: true,
      locationName: true,
      signups: {
        where: { status: 'REGISTERED' },
        select: { memberId: true, member: { select: { email: true, firstName: true } } },
      },
    },
  });

  if (!activity || activity.status !== 'PUBLISHED' || activity.startsAt < new Date()) return;

  await withTenantTransaction(tenant.id, async (uow) => {
    for (const signup of activity.signups) {
      await queueEmail(uow, ctx, {
        template: 'activity.reminder',
        toEmail: signup.member.email,
        memberId: signup.memberId,
        optOutCategory: 'activityReminders',
        vars: {
          title: activity.title,
          whenText: formatWhen(activity.startsAt, tenant.timezone, tenant.locale),
          location: activity.locationName,
          url: tenantUrl(loadEnv(), tenant, `/activities/${activity.id}`),
        },
      });
    }
  });

  logger.info(
    { activityId: activity.id, recipients: activity.signups.length },
    'activity reminders queued',
  );
}

/** Nudges members with an overdue charge or invoice; see `queuePaymentReminders` for the cadence. */
export async function processPaymentReminders(tenantId: string): Promise<void> {
  const tenant = await tenantContext(tenantId);
  if (!(await isModuleEnabled(tenant, 'invoicing'))) return;
  await queuePaymentReminders(tenant);
}

/** Daily sweep over every active association. */
export async function sweepPaymentReminders(): Promise<void> {
  const tenants = await systemClient().tenant.findMany({
    where: { deletedAt: null, status: { in: ['TRIAL', 'ACTIVE'] }, ...REAL_TENANT_WHERE },
    select: { id: true },
  });
  for (const tenant of tenants) {
    try {
      await processPaymentReminders(tenant.id);
    } catch (error) {
      logger.error({ err: error, tenantId: tenant.id }, 'payment reminders failed');
    }
  }
}

/**
 * Daily sweep: warns and then deactivates members whose dues stayed unpaid, for the
 * associations that switched it on (see `processUnpaidDues`).
 */
export async function sweepUnpaidExpiry(): Promise<void> {
  const tenants = await systemClient().tenant.findMany({
    where: { deletedAt: null, status: { in: ['TRIAL', 'ACTIVE'] }, ...REAL_TENANT_WHERE },
    select: { id: true },
  });
  for (const { id } of tenants) {
    try {
      const tenant = await tenantContext(id);
      // Expiry acts on dues invoices from billing runs; without the module nobody is billed.
      if (!(await isModuleEnabled(tenant, 'dues'))) continue;
      const { warned, expired } = await processUnpaidDues(tenant);
      if (warned + expired > 0)
        logger.info({ tenantId: id, warned, expired }, 'processed unpaid dues');
    } catch (error) {
      logger.error({ err: error, tenantId: id }, 'unpaid expiry failed');
    }
  }
}
