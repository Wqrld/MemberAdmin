import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { MemberSignupInput } from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { loadEnv } from '../config/env';
import type { ServiceContext } from '../context';
import { AppError, ConflictError, RateLimitError } from '../errors';
import { logger } from '../observability/logger';
import { getRedis } from '../redis';
import { signUp } from './member-service';

/**
 * Bot protection for the public sign-up forms. No third party, no cookies, no
 * fingerprinting: three cheap server-checked signals and two limits.
 *
 *  1. Honeypot: a field no human sees. Filled in = bot; it gets a fake success
 *     and nothing is stored.
 *  2. Signed form token (HMAC, key derived from ENCRYPTION_KEY) issued when the
 *     form loads: tenant, form, issue time. Too fast (< 3 s) or older than 24 h
 *     is refused with a friendly "try again" message.
 *  3. Proof of work (ALTCHA style): the token carries `sha256(salt + n)` for a
 *     random n below `POW_MAX_NUMBER`; the browser finds n in a Web Worker
 *     (tens of milliseconds to ~1 s). Each token is single-use (Redis, 25 h),
 *     the claim is released again when the submission fails validation so a
 *     human can correct a typo with the same token.
 *  4. Per-email: at most `EMAIL_ATTEMPTS_PER_DAY` attempts and
 *     `MAX_PENDING_PER_EMAIL` waiting applications per address (`+tag` aliases
 *     count as the same address).
 *  The per-IP and per-form request limit sits in the route (`rateLimit`).
 */

export const MIN_FILL_MS = 3_000;
export const MAX_AGE_MS = 24 * 3600_000;
export const POW_MIN_NUMBER = 5_000;
export const POW_MAX_NUMBER = 60_000;
export const EMAIL_ATTEMPTS_PER_DAY = 5;
export const MAX_PENDING_PER_EMAIL = 3;
const CLAIM_TTL_SECONDS = 25 * 3600;

export interface SignupProof {
  token: string;
  /** The solved proof-of-work number. */
  number: number;
  /** The honeypot field; must be empty. */
  website?: string | undefined;
}

export interface SignupChallenge {
  token: string;
  salt: string;
  challenge: string;
  maxNumber: number;
  /** Server clock at issue, ms since epoch. */
  issuedAt: number;
  minFillMs: number;
}

interface TokenPayload {
  v: 1;
  t: string;
  f: string;
  iat: number;
  s: string;
  c: string;
}

export type SignupBlockReason =
  | 'honeypot'
  | 'protection_missing'
  | 'token_invalid'
  | 'too_fast'
  | 'token_expired'
  | 'pow_invalid'
  | 'token_replayed'
  | 'email_limit'
  | 'email_pending';

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

function key(): Buffer {
  return createHmac('sha256', Buffer.from(loadEnv().ENCRYPTION_KEY, 'base64'))
    .update('signup-protection-v1')
    .digest();
}

const sign = (body: string): string => createHmac('sha256', key()).update(body).digest('base64url');

/** `formKey` is the form slug, or `-` for the generic `/join` form. */
export function issueSignupChallenge(
  ctx: ServiceContext,
  formKey: string,
  now: Date = new Date(),
): SignupChallenge {
  const salt = randomBytes(12).toString('hex');
  const n = randomInt(POW_MIN_NUMBER, POW_MAX_NUMBER + 1);
  const challenge = sha256Hex(`${salt}${n}`);
  const payload: TokenPayload = {
    v: 1,
    t: ctx.tenant.id,
    f: formKey,
    iat: now.getTime(),
    s: salt,
    c: challenge,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return {
    token: `${body}.${sign(body)}`,
    salt,
    challenge,
    maxNumber: POW_MAX_NUMBER,
    issuedAt: now.getTime(),
    minFillMs: MIN_FILL_MS,
  };
}

const MESSAGES: Record<string, string> = {
  protection_missing: 'Please reload the form and try again.',
  token_invalid: 'This form has expired. Please reload the page and try again.',
  too_fast: 'That was very quick. Please wait a moment and submit again.',
  token_expired: 'This form has been open for too long. Please reload the page and try again.',
  pow_invalid: 'We could not verify your browser. Please reload the page and try again.',
  token_replayed:
    'This form was already submitted. Please reload the page if you want to apply again.',
};

class ProtectionError extends AppError {
  constructor(reason: keyof typeof MESSAGES) {
    super(400, `signup.${reason}`, MESSAGES[reason]!);
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function parseToken(token: string): TokenPayload | null {
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    return p.v === 1 && typeof p.s === 'string' && typeof p.c === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** Throws `ProtectionError`; the reason is what the admin counter and logs record. */
export function checkSignupProof(
  ctx: ServiceContext,
  formKey: string,
  proof: SignupProof,
  now: Date = new Date(),
): { salt: string } {
  const p = parseToken(proof.token);
  if (!p || p.t !== ctx.tenant.id || p.f !== formKey) throw new ProtectionError('token_invalid');
  const age = now.getTime() - p.iat;
  if (age < MIN_FILL_MS) throw new ProtectionError('too_fast');
  if (age > MAX_AGE_MS) throw new ProtectionError('token_expired');
  if (
    !Number.isInteger(proof.number) ||
    proof.number < 0 ||
    proof.number > POW_MAX_NUMBER ||
    !safeEqual(sha256Hex(`${p.s}${proof.number}`), p.c)
  ) {
    throw new ProtectionError('pow_invalid');
  }
  return { salt: p.s };
}

/** `a.b+tag@Example.com` -> `{ local: 'a.b', domain: 'example.com' }`. */
export function signupEmailParts(email: string): { local: string; domain: string } {
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at).toLowerCase().split('+')[0]!;
  return { local, domain: email.slice(at + 1).toLowerCase() };
}

/** Counts a dropped submission on its form (no-op for the generic form or unknown slugs). */
export async function recordBlockedSignup(
  ctx: ServiceContext,
  formSlug: string | undefined,
  reason: SignupBlockReason,
): Promise<void> {
  logger.warn({ tenantId: ctx.tenant.id, formSlug, reason }, 'signup blocked');
  if (!formSlug) return;
  await forTenant(ctx.tenant.id).signupForm.updateMany({
    where: { slug: formSlug },
    data: { blockedCount: { increment: 1 }, lastBlockedAt: new Date() },
  });
}

export interface GuardedSignupResult {
  memberId: string;
  status: string;
  paymentRequested: boolean;
  mandateRequested: boolean;
  checkoutUrl: string | null;
  payToken: string | null;
}

/**
 * `signUp` behind the protection. Honeypot hits answer with a plausible
 * success (the bot learns nothing) and store nothing.
 */
export async function protectedSignUp(
  ctx: ServiceContext,
  input: MemberSignupInput,
  proof: SignupProof | undefined,
  now: Date = new Date(),
): Promise<GuardedSignupResult> {
  const slug = input.formSlug;
  const block = async (reason: SignupBlockReason, error: Error): Promise<never> => {
    await recordBlockedSignup(ctx, slug, reason);
    throw error;
  };

  if (proof?.website && proof.website.trim() !== '') {
    await recordBlockedSignup(ctx, slug, 'honeypot');
    return {
      memberId: randomUUID(),
      status: 'PENDING_APPROVAL',
      paymentRequested: false,
      mandateRequested: false,
      checkoutUrl: null,
      payToken: null,
    };
  }
  if (!proof) return block('protection_missing', new ProtectionError('protection_missing'));

  let salt: string;
  try {
    salt = checkSignupProof(ctx, slug ?? '-', proof, now).salt;
  } catch (error) {
    const code = error instanceof AppError ? error.code.replace('signup.', '') : 'token_invalid';
    return block(code as SignupBlockReason, error as Error);
  }

  const redis = getRedis();
  const claimKey = `signup-pow:${ctx.tenant.id}:${salt}`;
  const claimed = await redis.set(claimKey, '1', 'EX', CLAIM_TTL_SECONDS, 'NX');
  if (claimed !== 'OK') return block('token_replayed', new ProtectionError('token_replayed'));

  try {
    const { local, domain } = signupEmailParts(input.email);
    const attemptKey = `signup-email:${ctx.tenant.id}:${sha256Hex(`${local}@${domain}`)}`;
    const attempts = await redis.incr(attemptKey);
    if (attempts === 1) await redis.expire(attemptKey, 24 * 3600);
    if (attempts > EMAIL_ATTEMPTS_PER_DAY) {
      await recordBlockedSignup(ctx, slug, 'email_limit');
      throw new RateLimitError(
        await redis.ttl(attemptKey),
        'Too many applications for this email address',
      );
    }
    const pending = await forTenant(ctx.tenant.id).member.count({
      where: {
        status: 'PENDING_APPROVAL',
        deletedAt: null,
        OR: [
          { email: `${local}@${domain}` },
          { email: { startsWith: `${local}+`, endsWith: `@${domain}` } },
        ],
      },
    });
    if (pending >= MAX_PENDING_PER_EMAIL) {
      await recordBlockedSignup(ctx, slug, 'email_pending');
      throw new ConflictError(
        'signup.too_many_pending',
        'There are already applications waiting for this email address',
      );
    }
    return await signUp(ctx, input);
  } catch (error) {
    // A human fixing a typo reuses the same token; only a stored application burns it.
    if (error instanceof AppError && error.status < 500) await redis.del(claimKey);
    throw error;
  }
}
