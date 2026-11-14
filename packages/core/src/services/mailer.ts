import type { Prisma, UnitOfWork } from '@memberadmin/database';
import type { ServiceContext } from '../context';
import type { EmailTemplateId } from '../email/templates';
import { enqueue } from '../queue/queues';
import { assertSingleRecipient } from '../email/recipients';

/**
 * Notification categories a member can opt out of. Transactional mail (login
 * links, receipts, cancellations that affect them) has no opt-out: it is part
 * of the service, not marketing.
 */
export type OptOutCategory =
  'activityReminders' | 'paymentReminders' | 'waitlistAlerts' | 'newsletters';

export interface QueueEmailInput {
  template: EmailTemplateId;
  toEmail: string;
  memberId?: string | null;
  vars: Record<string, unknown>;
  /** When set, the mail is skipped if the member has opted out. */
  optOutCategory?: OptOutCategory;
  campaignId?: string | null;
}

/**
 * Writes the email row inside the caller's transaction and enqueues the send
 * only after it commits. A rolled-back signup therefore cannot leave a "you're
 * registered" email in flight.
 */
export async function queueEmail(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: QueueEmailInput,
): Promise<string | null> {
  assertSingleRecipient(input.toEmail);
  if (input.optOutCategory && input.memberId) {
    const preference = await uow.tx.notificationPreference.findUnique({
      where: { memberId: input.memberId },
      select: { [input.optOutCategory]: true } as Record<string, boolean>,
    });
    if (preference && preference[input.optOutCategory] === false) return null;
  }

  const message = await uow.tx.emailMessage.create({
    data: {
      tenantId: ctx.tenant.id,
      kind: input.campaignId ? 'CAMPAIGN' : 'TRANSACTIONAL',
      campaignId: input.campaignId ?? null,
      memberId: input.memberId ?? null,
      toEmail: input.toEmail,
      subject: '',
      template: input.template,
      payload: input.vars as Prisma.InputJsonValue,
      status: 'QUEUED',
    },
    select: { id: true },
  });

  uow.afterCommit(() => enqueue('email', { emailMessageId: message.id, tenantId: ctx.tenant.id }));

  return message.id;
}
