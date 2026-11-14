import {
  PERMISSIONS,
  type NotificationPreferencesInput,
  type NotificationPreferencesView,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertSelfOrPermission, isSelf } from '../authz';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError } from '../errors';
import { clearUnsubscribeOf, recordConsent } from './consent-service';

export async function getPreferences(
  ctx: ServiceContext,
  memberId: string,
): Promise<NotificationPreferencesView> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.MEMBERS_READ);

  const preference = await forTenant(ctx.tenant.id).notificationPreference.findUnique({
    where: { memberId },
    select: {
      newsletters: true,
      activityReminders: true,
      paymentReminders: true,
      waitlistAlerts: true,
    },
  });
  if (!preference) throw new NotFoundError('Notification preferences');
  return preference;
}

/** Self only: the board does not get to opt someone in or out on their behalf. */
export async function updatePreferences(
  ctx: ServiceContext,
  memberId: string,
  input: NotificationPreferencesInput,
): Promise<NotificationPreferencesView> {
  if (!isSelf(ctx.actor, memberId)) {
    throw new ForbiddenError('Notification preferences can only be changed by their owner');
  }

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    // The newsletter switch and the newsletter consent are one setting.
    if (input.newsletters !== undefined) {
      await recordConsent(uow, ctx, memberId, {
        purpose: 'NEWSLETTER',
        given: input.newsletters,
        source: 'PROFILE',
      });
      if (input.newsletters) await clearUnsubscribeOf(uow, ctx.tenant.id, memberId);
    }
    return uow.tx.notificationPreference.upsert({
      where: { memberId },
      create: { memberId, tenantId: ctx.tenant.id, ...input },
      update: input,
      select: {
        newsletters: true,
        activityReminders: true,
        paymentReminders: true,
        waitlistAlerts: true,
      },
    });
  });
}
