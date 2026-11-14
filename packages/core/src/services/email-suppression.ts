import type { TransactionClient } from '@memberadmin/database';

export const normaliseEmail = (email: string): string => email.trim().toLowerCase();

type Tx = TransactionClient;

/** Which of these addresses are on the suppression list (any reason)? */
export async function suppressedAddresses(
  tx: Pick<Tx, 'emailSuppression'>,
  tenantId: string,
  emails: string[],
): Promise<Set<string>> {
  if (emails.length === 0) return new Set();
  const rows = await tx.emailSuppression.findMany({
    where: { tenantId, email: { in: [...new Set(emails.map(normaliseEmail))] } },
    select: { email: true },
  });
  return new Set(rows.map((row) => row.email));
}

/**
 * Adds an address. A stronger reason wins: a complaint is never downgraded to
 * an unsubscribe, and nothing overwrites a complaint.
 */
export async function addSuppression(
  tx: Pick<Tx, 'emailSuppression'>,
  tenantId: string,
  input: {
    email: string;
    reason: 'UNSUBSCRIBED' | 'BOUNCED' | 'COMPLAINED' | 'MANUAL';
    source?: string | undefined;
    detail?: string | undefined;
  },
): Promise<void> {
  const email = normaliseEmail(input.email);
  const existing = await tx.emailSuppression.findUnique({
    where: { tenantId_email: { tenantId, email } },
    select: { reason: true },
  });
  if (existing?.reason === 'COMPLAINED') return;
  if (existing && input.reason === 'UNSUBSCRIBED') return;
  await tx.emailSuppression.upsert({
    where: { tenantId_email: { tenantId, email } },
    create: {
      tenantId,
      email,
      reason: input.reason,
      source: input.source ?? null,
      detail: input.detail?.slice(0, 500) ?? null,
    },
    update: {
      reason: input.reason,
      source: input.source ?? null,
      detail: input.detail?.slice(0, 500) ?? null,
    },
  });
}

/** A member who opts back in to newsletters leaves the list again (unsubscribes only). */
export async function clearUnsubscribe(
  tx: Pick<Tx, 'emailSuppression'>,
  tenantId: string,
  email: string,
): Promise<void> {
  await tx.emailSuppression.deleteMany({
    where: { tenantId, email: normaliseEmail(email), reason: 'UNSUBSCRIBED' },
  });
}
