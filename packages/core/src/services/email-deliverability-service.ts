import {
  PERMISSIONS,
  type EmailEventsInput,
  type Page,
  type SuppressionListQuery,
  type SuppressionView,
} from '@memberadmin/contracts';
import { forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { assertPermission } from '../authz';
import { loadEnv, tenantUrl, type TenantUrlTarget } from '../config/env';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError, UnauthorizedError } from '../errors';
import { logger } from '../observability/logger';
import { recordAudit } from './audit-service';
import { setConsent } from './consent-service';
import { addSuppression, normaliseEmail } from './email-suppression';

// --- signed unsubscribe tokens ------------------------------------------------

interface UnsubscribePayload {
  /** tenant id */
  t: string;
  /** recipient address */
  e: string;
  /** originating email message, for the audit trail */
  m?: string;
}

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url');

function signature(body: string): Buffer {
  const key = Buffer.from(loadEnv().ENCRYPTION_KEY, 'base64');
  return createHmac('sha256', key).update(`unsubscribe.v1:${body}`).digest();
}

/**
 * `payload.signature`, both base64url. Stateless and without expiry on
 * purpose: an unsubscribe link in an old newsletter must keep working. It can
 * only ever do one thing (suppress that address in that association).
 */
export function signUnsubscribeToken(tenantId: string, email: string, messageId?: string): string {
  const body = b64(
    JSON.stringify({
      t: tenantId,
      e: normaliseEmail(email),
      ...(messageId ? { m: messageId } : {}),
    }),
  );
  return `${body}.${b64(signature(body))}`;
}

export function verifyUnsubscribeToken(token: string): UnsubscribePayload | null {
  const [body, sig, ...rest] = token.split('.');
  if (!body || !sig || rest.length > 0) return null;
  const expected = signature(body);
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as UnsubscribePayload;
    return typeof parsed.t === 'string' && typeof parsed.e === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export const unsubscribeUrl = (tenant: string | TenantUrlTarget, token: string): string =>
  tenantUrl(loadEnv(), tenant, `/api/email/unsubscribe/${token}`);

function payloadFor(tenant: TenantContext, token: string): UnsubscribePayload {
  const payload = verifyUnsubscribeToken(token);
  if (!payload || payload.t !== tenant.id) {
    throw new UnauthorizedError('This unsubscribe link is not valid', 'invalid_token');
  }
  return payload;
}

const maskEmail = (email: string): string => {
  const [name = '', domain = ''] = email.split('@');
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(name.length - 2, 1))}@${domain}`;
};

export async function getUnsubscribeInfo(
  tenant: TenantContext,
  token: string,
): Promise<{ associationName: string; email: string; alreadyUnsubscribed: boolean }> {
  const payload = payloadFor(tenant, token);
  const existing = await forTenant(tenant.id).emailSuppression.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email: payload.e } },
    select: { id: true },
  });
  return {
    associationName: tenant.name,
    email: maskEmail(payload.e),
    alreadyUnsubscribed: !!existing,
  };
}

/**
 * One-click (RFC 8058) and link unsubscribe. Suppresses the address for
 * campaigns and withdraws the newsletter consent of the member behind it, so
 * the member's profile shows the truth. Idempotent.
 */
export async function unsubscribeByToken(ctx: ServiceContext, token: string): Promise<void> {
  const payload = payloadFor(ctx.tenant, token);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await addSuppression(uow.tx, ctx.tenant.id, {
      email: payload.e,
      reason: 'UNSUBSCRIBED',
      source: 'one-click',
    });
    const member = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: payload.e } },
      select: { id: true },
    });
    if (member) {
      await setConsent(uow, ctx, member.id, {
        purpose: 'NEWSLETTER',
        given: false,
        source: 'EMAIL_LINK',
        sourceRef: payload.m ?? null,
      });
    }
    await recordAudit(uow, ctx, {
      action: 'email.unsubscribed',
      entityType: 'EmailSuppression',
      after: { email: payload.e, messageId: payload.m ?? null },
    });
  });
}

// --- suppression list (board) -------------------------------------------------

const toView = (row: {
  id: string;
  email: string;
  reason: SuppressionView['reason'];
  source: string | null;
  detail: string | null;
  createdAt: Date;
}): SuppressionView => ({
  id: row.id,
  email: row.email,
  reason: row.reason,
  source: row.source,
  detail: row.detail,
  createdAt: row.createdAt.toISOString(),
});

export async function listSuppressions(
  ctx: ServiceContext,
  query: SuppressionListQuery,
): Promise<Page<SuppressionView>> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  const items = await forTenant(ctx.tenant.id).emailSuppression.findMany({
    where: {
      ...(query.reason ? { reason: query.reason } : {}),
      ...(query.q ? { email: { contains: query.q.toLowerCase() } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page.map(toView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function addManualSuppression(
  ctx: ServiceContext,
  input: { email: string; detail?: string | undefined },
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await addSuppression(uow.tx, ctx.tenant.id, {
      email: input.email,
      reason: 'MANUAL',
      source: 'board',
      detail: input.detail,
    });
    await recordAudit(uow, ctx, {
      action: 'email.suppressed',
      entityType: 'EmailSuppression',
      after: { email: normaliseEmail(input.email) },
    });
  });
}

/** Removing an entry re-enables campaigns to that address; bounces can be lifted by the board once fixed. */
export async function removeSuppression(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMUNICATIONS_SEND);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.emailSuppression.findUnique({ where: { id } });
    if (!row) throw new NotFoundError('Suppression');
    if (row.reason === 'COMPLAINED') {
      throw new ConflictError(
        'suppression.complaint',
        'A spam complaint cannot be lifted; the recipient has to opt in again',
      );
    }
    await uow.tx.emailSuppression.delete({ where: { id } });
    await recordAudit(uow, ctx, {
      action: 'email.suppression_removed',
      entityType: 'EmailSuppression',
      entityId: id,
      before: { email: row.email, reason: row.reason },
    });
  });
}

// --- provider events ---------------------------------------------------------

export interface EmailEventsResult {
  processed: number;
  ignored: number;
}

/**
 * Applies delivery events from the mail provider. Not tenant-scoped (the
 * provider posts to one URL), so the tenant is derived from the message or the
 * `tenantSlug` in the event. A permanent bounce or a complaint suppresses the
 * address for campaigns; a complaint also withdraws newsletter consent.
 */
export async function applyEmailEvents(input: EmailEventsInput): Promise<EmailEventsResult> {
  const base = systemClient();
  let processed = 0;
  let ignored = 0;

  for (const event of input.events) {
    let tenantId: string | null = null;
    let messageId: string | null = null;
    let address = event.email ?? null;

    if (event.providerMessageId) {
      const message = await base.emailMessage.findFirst({
        where: { providerMessageId: event.providerMessageId },
        select: { id: true, tenantId: true, toEmail: true },
      });
      if (message) {
        tenantId = message.tenantId;
        messageId = message.id;
        address = address ?? message.toEmail;
      }
    }
    if (!tenantId && event.tenantSlug) {
      const tenant = await base.tenant.findUnique({
        where: { slug: event.tenantSlug },
        select: { id: true },
      });
      tenantId = tenant?.id ?? null;
    }
    if (!tenantId || !address) {
      ignored++;
      continue;
    }

    const tenant = await base.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: {
        id: true,
        slug: true,
        name: true,
        timezone: true,
        locale: true,
        currency: true,
        requiresApproval: true,
      },
    });
    const ctx = systemContext(tenant, 'email-webhook');
    const email = normaliseEmail(address);

    await withTenantTransaction(tenantId, async (uow) => {
      if (event.type === 'delivered') {
        if (messageId) {
          await uow.tx.emailMessage.updateMany({
            where: { id: messageId, status: 'SENT' },
            data: { status: 'DELIVERED' },
          });
        }
        return;
      }

      const complaint = event.type === 'complaint';
      if (messageId) {
        await uow.tx.emailMessage.updateMany({
          where: { id: messageId },
          data: { status: complaint ? 'COMPLAINED' : 'BOUNCED', error: event.reason ?? null },
        });
      }
      if (complaint || event.permanent) {
        await addSuppression(uow.tx, tenantId, {
          email,
          reason: complaint ? 'COMPLAINED' : 'BOUNCED',
          source: 'webhook',
          detail: event.reason,
        });
      }
      if (complaint) {
        const member = await uow.tx.member.findUnique({
          where: { tenantId_email: { tenantId, email } },
          select: { id: true },
        });
        if (member) {
          await setConsent(uow, ctx, member.id, {
            purpose: 'NEWSLETTER',
            given: false,
            source: 'API',
            sourceRef: 'complaint',
          });
        }
      }
      await recordAudit(uow, ctx, {
        action: complaint ? 'email.complaint' : 'email.bounced',
        entityType: 'EmailMessage',
        entityId: messageId,
        after: { email, permanent: event.permanent, reason: event.reason ?? null },
      });
    });
    processed++;
  }
  logger.info({ processed, ignored }, 'email events applied');
  return { processed, ignored };
}
