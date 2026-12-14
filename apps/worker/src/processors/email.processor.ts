import {
  CAMPAIGN_TEST_TEMPLATE,
  finalizeCampaignIfDone,
  isTemplateId,
  loadCampaignBrand,
  loadTemplateOverrides,
  renderCampaignMessage,
  loadEnv,
  renderActivityIcsForMail,
  renderInvoicePdfById,
  logger,
  ports,
  renderTemplate,
  tenantUrl,
  primaryDomainSelect,
  primaryHostnameOf,
  type JobPayloads,
} from '@memberadmin/core';
import { forTenant, systemClient } from '@memberadmin/database';

/**
 * Sends one queued email.
 *
 * The body is rendered here, not when the mail was queued: the row holds the
 * template id and its variables, so a template fix reaches everything still in
 * the queue and no personal data ever sits in Redis.
 *
 * Idempotency: a message already marked SENT is skipped, so a retry after a
 * crash between "SMTP accepted" and "row updated" does not send twice.
 *
 * A failed attempt leaves the row QUEUED (with the error) while BullMQ still
 * has retries left; only the last attempt marks it FAILED. That keeps a
 * campaign SENDING until every message is really done.
 */
export async function processEmail(
  payload: JobPayloads['email'],
  options: { finalAttempt?: boolean } = {},
): Promise<void> {
  const finalAttempt = options.finalAttempt ?? true;
  const db = forTenant(payload.tenantId);

  const message = await db.emailMessage.findUnique({
    where: { id: payload.emailMessageId },
    select: {
      id: true,
      toEmail: true,
      template: true,
      payload: true,
      status: true,
      subject: true,
      memberId: true,
      kind: true,
      campaignId: true,
      campaign: {
        select: {
          subject: true,
          bodyHtml: true,
          bodyText: true,
          replyTo: true,
          attachmentFileIds: true,
        },
      },
    },
  });

  if (!message) {
    logger.warn({ ...payload }, 'email message vanished before sending');
    return;
  }
  if (message.status !== 'QUEUED' && message.status !== 'FAILED') return;

  const tenant = await systemClient().tenant.findUniqueOrThrow({
    where: { id: payload.tenantId },
    select: {
      name: true,
      slug: true,
      locale: true,
      timezone: true,
      currency: true,
      contactEmail: true,
      branding: { select: { primaryColor: true } },
      ...primaryDomainSelect,
    },
  });

  const context = {
    tenantName: tenant.name,
    primaryColor: tenant.branding?.primaryColor ?? '#1d4ed8',
    appUrl: tenantUrl(loadEnv(), { slug: tenant.slug, primaryHostname: primaryHostnameOf(tenant) }),
  };

  let subject: string;
  let html: string;
  let text: string | undefined;
  let headers: Record<string, string> | undefined;
  let replyTo: string | undefined;
  let attachmentFileIds: string[] = [];

  const member = message.memberId
    ? await db.member.findUnique({
        where: { id: message.memberId },
        select: {
          locale: true,
          deletedAt: true,
          notificationPreference: { select: { newsletters: true } },
        },
      })
    : null;

  const renderTenant = {
    id: payload.tenantId,
    slug: tenant.slug,
    name: tenant.name,
    locale: tenant.locale,
    currency: tenant.currency,
    primaryHostname: primaryHostnameOf(tenant),
  };

  if (message.campaign && message.campaignId) {
    // Unsubscribed, bounced, opted out or trashed between queueing and sending: do not send.
    const suppressed = await db.emailSuppression.findUnique({
      where: {
        tenantId_email: { tenantId: payload.tenantId, email: message.toEmail.toLowerCase() },
      },
      select: { id: true },
    });
    const skipReason = suppressed
      ? 'suppressed'
      : member?.notificationPreference?.newsletters === false
        ? 'no_newsletter_consent'
        : member?.deletedAt
          ? 'member_removed'
          : null;
    if (skipReason) {
      await db.emailMessage.update({
        where: { id: message.id },
        data: { status: 'SKIPPED', error: skipReason },
      });
      await finalizeCampaignIfDone(payload.tenantId, message.campaignId);
      return;
    }
    const rendered = await renderCampaignMessage(
      renderTenant,
      { id: message.id, memberId: message.memberId, toEmail: message.toEmail },
      message.campaign,
      member?.locale,
      await loadCampaignBrand(renderTenant),
    );
    subject = rendered.subject;
    html = rendered.html;
    text = rendered.text;
    headers = rendered.headers;
    replyTo = message.campaign.replyTo ?? tenant.contactEmail ?? undefined;
    attachmentFileIds = message.campaign.attachmentFileIds;
  } else if (message.template === CAMPAIGN_TEST_TEMPLATE) {
    // A test of a saved campaign: rendered exactly as this member would get it.
    const campaignId = ((message.payload ?? {}) as { campaignId?: string }).campaignId;
    const campaign = campaignId
      ? await db.emailCampaign.findUnique({
          where: { id: campaignId },
          select: {
            subject: true,
            bodyHtml: true,
            bodyText: true,
            replyTo: true,
            attachmentFileIds: true,
          },
        })
      : null;
    if (!campaign) {
      await db.emailMessage.update({
        where: { id: message.id },
        data: { status: 'FAILED', error: 'campaign_deleted' },
      });
      return;
    }
    const rendered = await renderCampaignMessage(
      renderTenant,
      { id: message.id, memberId: message.memberId, toEmail: message.toEmail },
      campaign,
      member?.locale,
      await loadCampaignBrand(renderTenant),
    );
    subject = `[Test] ${rendered.subject}`;
    html = rendered.html;
    text = rendered.text;
    // No List-Unsubscribe on a test: one click would unsubscribe the board member.
    replyTo = campaign.replyTo ?? tenant.contactEmail ?? undefined;
    attachmentFileIds = campaign.attachmentFileIds;
  } else if (message.template && isTemplateId(message.template)) {
    const rendered = renderTemplate(
      message.template,
      context,
      (message.payload ?? {}) as Record<string, unknown>,
      {
        locale:
          member?.locale ||
          ((message.payload ?? {}) as { locale?: string }).locale ||
          tenant.locale,
        overrides: await loadTemplateOverrides(payload.tenantId, message.template),
      },
    );
    subject = rendered.subject;
    html = rendered.html;
  } else {
    await db.emailMessage.update({
      where: { id: message.id },
      data: { status: 'FAILED', error: `Unknown template: ${message.template ?? 'none'}` },
    });
    logger.error({ messageId: message.id, template: message.template }, 'unknown email template');
    return;
  }

  // Invoice mails carry the PDF, rendered fresh so it reflects the current state.
  const attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
  const invoicePayload = (message.payload ?? {}) as Record<string, unknown>;
  if (message.template === 'invoice.new' && typeof invoicePayload.invoiceId === 'string') {
    try {
      const pdf = await renderInvoicePdfById(payload.tenantId, invoicePayload.invoiceId);
      attachments.push({
        filename: pdf.filename,
        content: pdf.body,
        contentType: 'application/pdf',
      });
    } catch (error) {
      logger.error({ err: error, messageId: message.id }, 'could not render invoice pdf');
      throw error;
    }
  }

  // The sign-up confirmation carries the event as a calendar file. It is a nicety:
  // if the activity cannot be read, the mail still goes out without it.
  if (
    (message.template === 'signup.confirmed' || message.template === 'ticket.confirmed') &&
    typeof invoicePayload.activity_id === 'string'
  ) {
    try {
      const ics = await renderActivityIcsForMail(
        {
          id: payload.tenantId,
          slug: tenant.slug,
          name: tenant.name,
          timezone: tenant.timezone,
          primaryHostname: primaryHostnameOf(tenant),
        },
        invoicePayload.activity_id,
      );
      attachments.push({
        filename: ics.filename,
        content: Buffer.from(ics.body, 'utf8'),
        contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
      });
    } catch (error) {
      logger.warn({ err: error, messageId: message.id }, 'could not attach calendar file');
    }
  }

  // Campaign attachments: read once per message from storage. A file deleted
  // since scheduling is left out rather than failing the whole send.
  if (attachmentFileIds.length > 0) {
    const files = await db.fileObject.findMany({
      where: { id: { in: attachmentFileIds }, deletedAt: null },
      select: { storageKey: true, filename: true, contentType: true },
    });
    for (const file of files) {
      attachments.push({
        filename: file.filename,
        content: await ports.storage().get(file.storageKey),
        contentType: file.contentType,
      });
    }
  }

  try {
    const result = await ports.email(payload.tenantId).send({
      to: message.toEmail,
      subject,
      html,
      ...(text ? { text } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(headers ? { headers } : {}),
      ...(replyTo ? { replyTo } : {}),
      fromName: tenant.name,
    });
    await db.emailMessage.update({
      where: { id: message.id },
      data: {
        status: 'SENT',
        subject,
        sentAt: new Date(),
        providerMessageId: result.providerMessageId ?? null,
        error: null,
      },
    });
  } catch (error) {
    await db.emailMessage.update({
      where: { id: message.id },
      data: {
        status: finalAttempt ? 'FAILED' : 'QUEUED',
        subject,
        error: (error instanceof Error ? error.message : 'unknown').slice(0, 1000),
      },
    });
    if (finalAttempt && message.campaignId) {
      await finalizeCampaignIfDone(payload.tenantId, message.campaignId);
    }
    // Rethrow so BullMQ retries with backoff; the row records the last attempt.
    throw error;
  }
  if (message.campaignId) await finalizeCampaignIfDone(payload.tenantId, message.campaignId);
}
