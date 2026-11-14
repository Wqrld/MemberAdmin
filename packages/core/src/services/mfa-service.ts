import { createHmac, randomBytes, randomInt } from 'node:crypto';
import type {
  ConfirmTotpInput,
  EnrollTotpInput,
  TotpEnrollment,
  UseRecoveryCodeInput,
} from '@memberadmin/contracts';
import { withTenantTransaction, type TransactionClient } from '@memberadmin/database';
import { isSelf } from '../authz';
import { loadEnv } from '../config/env';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../errors';
import { getRedis } from '../redis';
import { decryptSecret, encryptSecret, hashToken, safeEqual } from '../security/crypto';
import { recordAudit } from './audit-service';
import { cacheKey } from './auth-service';

const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1;
const RECOVERY_CODE_COUNT = 8;
/** Excludes visually ambiguous characters (0/O, 1/I). */
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function assertActingOnSelf(ctx: ServiceContext, memberId: string): void {
  if (!isSelf(ctx.actor, memberId)) {
    throw new ForbiddenError('Two-factor authentication can only be managed by its owner');
  }
}

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function hotp(secret: Buffer, counter: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', secret).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(code % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

export function verifyTotpCode(secret: Buffer, code: string, at = Date.now()): boolean {
  const counter = Math.floor(at / 1000 / TOTP_STEP_SECONDS);
  for (let drift = -TOTP_WINDOW; drift <= TOTP_WINDOW; drift += 1) {
    if (safeEqual(hotp(secret, counter + drift), code)) return true;
  }
  return false;
}

function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    Array.from({ length: 10 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join(
      '',
    ),
  );
}

async function satisfyCurrentSession(tx: TransactionClient, ctx: ServiceContext): Promise<void> {
  if (ctx.actor.type !== 'MEMBER') return;
  const session = await tx.session.findFirst({
    where: { id: ctx.actor.sessionId, mfaSatisfiedAt: null },
    select: { id: true, tokenHash: true },
  });
  if (!session) return;

  await tx.session.update({ where: { id: session.id }, data: { mfaSatisfiedAt: new Date() } });
  await getRedis().del(cacheKey(ctx.tenant.id, session.tokenHash));
}

/**
 * Proves possession of an existing second factor: a current TOTP code or an
 * unused recovery code (consumed). Returns false when neither matches.
 */
async function proveSecondFactor(
  tx: TransactionClient,
  memberId: string,
  code: string,
): Promise<boolean> {
  const env = loadEnv();
  const credentials = await tx.mfaCredential.findMany({
    where: { memberId, confirmedAt: { not: null } },
    select: { id: true, secretEncrypted: true, recoveryCodeHashes: true },
  });
  if (/^\d{6}$/.test(code)) {
    return credentials.some((credential) =>
      verifyTotpCode(
        base32Decode(decryptSecret(Buffer.from(credential.secretEncrypted), env.ENCRYPTION_KEY)),
        code,
      ),
    );
  }
  const codeHash = hashToken(code.toUpperCase());
  const holder = credentials.find((credential) => credential.recoveryCodeHashes.includes(codeHash));
  if (!holder) return false;
  await tx.mfaCredential.update({
    where: { id: holder.id },
    data: { recoveryCodeHashes: holder.recoveryCodeHashes.filter((hash) => hash !== codeHash) },
  });
  return true;
}

/** Starts enrolment: a secret and recovery codes are generated but nothing is active until confirmed. */
export async function enrollTotp(
  ctx: ServiceContext,
  memberId: string,
  input: EnrollTotpInput,
): Promise<TotpEnrollment> {
  assertActingOnSelf(ctx, memberId);

  const secretBytes = randomBytes(20);
  const secret = base32Encode(secretBytes);
  const recoveryCodes = generateRecoveryCodes();
  const env = loadEnv();

  let failure: Error | undefined;
  const result = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findUnique({
      where: { id: memberId },
      select: { email: true },
    });
    if (!member) throw new NotFoundError('Member');

    // An active secret is never replaced silently: re-enrolling needs a code
    // from the current factor, so a hijacked session cannot add its own device.
    const active = await uow.tx.mfaCredential.count({
      where: { memberId, confirmedAt: { not: null } },
    });
    if (active > 0) {
      if (!input.code) {
        throw new ForbiddenError(
          'Enter a code from your current authenticator to set up a new one',
          'mfa_code_required',
        );
      }
      if (!(await proveSecondFactor(uow.tx, memberId, input.code))) {
        failure = new UnauthorizedError('Incorrect code', 'invalid_totp');
        return null;
      }
    }
    // Abandoned, never-confirmed enrolments are dropped.
    await uow.tx.mfaCredential.deleteMany({ where: { memberId, confirmedAt: null } });

    const credential = await uow.tx.mfaCredential.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId,
        method: 'TOTP',
        secretEncrypted: new Uint8Array(encryptSecret(secret, env.ENCRYPTION_KEY)),
        recoveryCodeHashes: recoveryCodes.map((code) => hashToken(code)),
      },
      select: { id: true },
    });

    const issuer = ctx.tenant.name;
    const label = input.label?.trim() || member.email;
    const otpauthUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;

    await recordAudit(uow, ctx, {
      action: 'mfa.enroll_started',
      entityType: 'Member',
      entityId: memberId,
    });

    return { mfaId: credential.id, otpauthUrl, secret, recoveryCodes };
  });
  if (failure || !result) throw failure ?? new UnauthorizedError('Incorrect code', 'invalid_totp');
  return result;
}

/** Confirms enrolment with a code from the authenticator app. */
export async function confirmTotp(
  ctx: ServiceContext,
  memberId: string,
  input: ConfirmTotpInput,
): Promise<void> {
  assertActingOnSelf(ctx, memberId);
  const env = loadEnv();

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const credential = await uow.tx.mfaCredential.findFirst({
      where: { id: input.mfaId, memberId, confirmedAt: null },
      select: { id: true, secretEncrypted: true },
    });
    if (!credential) throw new NotFoundError('Pending two-factor enrolment');

    const secret = base32Decode(
      decryptSecret(Buffer.from(credential.secretEncrypted), env.ENCRYPTION_KEY),
    );
    if (!verifyTotpCode(secret, input.code)) {
      throw new ValidationError('Incorrect code', [{ path: 'code', message: 'Incorrect code' }]);
    }

    // The new authenticator replaces any earlier one (enrol required a code for that).
    await uow.tx.mfaCredential.deleteMany({
      where: { memberId, id: { not: credential.id } },
    });
    await uow.tx.mfaCredential.update({
      where: { id: credential.id },
      data: { confirmedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'mfa.enabled',
      entityType: 'Member',
      entityId: memberId,
    });
  });
}

/** Closes a half-open session after login when a second factor is configured. */
export async function verifyTotp(
  ctx: ServiceContext,
  memberId: string,
  input: { code: string },
): Promise<void> {
  assertActingOnSelf(ctx, memberId);
  const env = loadEnv();

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const credentials = await uow.tx.mfaCredential.findMany({
      where: { memberId, confirmedAt: { not: null } },
      select: { id: true, secretEncrypted: true },
    });
    if (credentials.length === 0) throw new NotFoundError('Two-factor authentication');

    const matched = credentials.find((credential) =>
      verifyTotpCode(
        base32Decode(decryptSecret(Buffer.from(credential.secretEncrypted), env.ENCRYPTION_KEY)),
        input.code,
      ),
    );
    if (!matched) throw new UnauthorizedError('Incorrect code', 'invalid_totp');

    await uow.tx.mfaCredential.update({
      where: { id: matched.id },
      data: { lastUsedAt: new Date() },
    });
    await satisfyCurrentSession(uow.tx, ctx);
  });
}

export async function useRecoveryCode(
  ctx: ServiceContext,
  memberId: string,
  input: UseRecoveryCodeInput,
): Promise<void> {
  assertActingOnSelf(ctx, memberId);
  const codeHash = hashToken(input.code.toUpperCase());

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const credential = await uow.tx.mfaCredential.findFirst({
      where: { memberId, confirmedAt: { not: null }, recoveryCodeHashes: { has: codeHash } },
      select: { id: true, recoveryCodeHashes: true },
    });
    if (!credential) throw new UnauthorizedError('Invalid recovery code', 'invalid_recovery_code');

    // Single use: the code is removed the moment it succeeds.
    await uow.tx.mfaCredential.update({
      where: { id: credential.id },
      data: {
        recoveryCodeHashes: credential.recoveryCodeHashes.filter((hash) => hash !== codeHash),
        lastUsedAt: new Date(),
      },
    });
    await satisfyCurrentSession(uow.tx, ctx);
    await recordAudit(uow, ctx, {
      action: 'mfa.recovery_code_used',
      entityType: 'Member',
      entityId: memberId,
    });
  });
}

/** Turns two-step verification off; needs a valid TOTP code or an unused recovery code. */
export async function disableMfa(
  ctx: ServiceContext,
  memberId: string,
  input: { code: string },
): Promise<void> {
  assertActingOnSelf(ctx, memberId);

  let failure: Error | undefined;
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    if (!(await proveSecondFactor(uow.tx, memberId, input.code))) {
      failure = new UnauthorizedError('Incorrect code', 'invalid_totp');
      return;
    }
    await uow.tx.mfaCredential.deleteMany({ where: { memberId } });
    await recordAudit(uow, ctx, {
      action: 'mfa.disabled',
      entityType: 'Member',
      entityId: memberId,
    });
  });
  if (failure) throw failure;
}
