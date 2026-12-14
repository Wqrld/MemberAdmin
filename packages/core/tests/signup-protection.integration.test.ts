import { createHash } from 'node:crypto';
import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { getRedis } from '../src/redis';
import { dismissApplications } from '../src/services/member-service';
import { createSignupForm } from '../src/services/signup-form-service';
import {
  MAX_AGE_MS,
  MAX_PENDING_PER_EMAIL,
  issueSignupChallenge,
  protectedSignUp,
  type SignupChallenge,
} from '../src/services/signup-protection';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

/** What the browser worker does. */
function solve(c: SignupChallenge): number {
  for (let n = 0; n <= c.maxNumber; n++) {
    if (createHash('sha256').update(`${c.salt}${n}`).digest('hex') === c.challenge) return n;
  }
  throw new Error('unsolvable');
}

describe.skipIf(!available)('sign-up spam protection', () => {
  let t: TestTenant;
  let anon: ServiceContext;
  const stamp = Date.now();
  const slug = 'spam';
  const body = (n: string, extra: Record<string, unknown> = {}) =>
    ({
      firstName: n,
      lastName: 'Lid',
      email: `${n}-${stamp}@spam.test`,
      acceptTerms: true as const,
      formSlug: slug,
      ...extra,
    }) as never;
  /** A challenge that was issued `ageMs` ago, with its proof. */
  const proof = (ageMs: number, formKey = slug) => {
    const c = issueSignupChallenge(anon, formKey, new Date(Date.now() - ageMs));
    return { token: c.token, number: solve(c) };
  };
  const blocked = async () =>
    (await forTenant(t.tenant.id).signupForm.findFirstOrThrow({ where: { slug } })).blockedCount;
  const memberCount = () =>
    systemClient().member.count({
      where: { tenantId: t.tenant.id, status: { in: ['PENDING_APPROVAL', 'ACTIVE'] } },
    });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('spam');
    anon = { ...t.boardCtx, actor: { type: 'ANONYMOUS', label: 'anonymous' } } as ServiceContext;
    await createSignupForm(t.boardCtx, {
      slug,
      title: 'Spam test',
      customFieldIds: [],
      consents: [],
      requiresApproval: true,
      paymentOnSignup: false,
      mandateOnSignup: false,
      embedAllowedOrigins: [],
      active: true,
    } as never);
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('accepts a human-speed submission with a valid proof', async () => {
    const r = await protectedSignUp(anon, body('human'), proof(5_000));
    expect(r.status).toBe('PENDING_APPROVAL');
    expect(await blocked()).toBe(0);
  });

  it('answers a honeypot hit with a fake success, stores nothing and counts it', async () => {
    const before = await memberCount();
    const r = await protectedSignUp(anon, body('bot'), {
      ...proof(5_000),
      website: 'http://spam.example',
    });
    expect(r.status).toBe('PENDING_APPROVAL');
    expect(r.memberId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await memberCount()).toBe(before);
    expect(await blocked()).toBe(1);
  });

  it('rejects a missing proof, a too-fast submit and an expired token with friendly codes', async () => {
    await expect(protectedSignUp(anon, body('noproof'), undefined)).rejects.toMatchObject({
      code: 'signup.protection_missing',
    });
    await expect(protectedSignUp(anon, body('fast'), proof(500))).rejects.toMatchObject({
      code: 'signup.too_fast',
    });
    await expect(
      protectedSignUp(anon, body('old'), proof(MAX_AGE_MS + 60_000)),
    ).rejects.toMatchObject({ code: 'signup.token_expired' });
    expect(await blocked()).toBe(4);
  });

  it('rejects forged tokens, other forms, other tenants and a wrong proof-of-work', async () => {
    const good = proof(5_000);
    const [payload, sig] = good.token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload!, 'base64url').toString()), iat: 1 }),
    ).toString('base64url');
    await expect(
      protectedSignUp(anon, body('forged'), { token: `${forged}.${sig}`, number: good.number }),
    ).rejects.toMatchObject({ code: 'signup.token_invalid' });
    await expect(
      protectedSignUp(anon, body('junk'), { token: 'abc.def', number: 1 }),
    ).rejects.toMatchObject({ code: 'signup.token_invalid' });
    await expect(
      protectedSignUp(anon, body('otherform'), proof(5_000, 'another-form')),
    ).rejects.toMatchObject({ code: 'signup.token_invalid' });
    const elsewhere = {
      ...anon,
      tenant: { ...t.tenant, id: '00000000-0000-7000-8000-000000000000' },
    };
    const foreign = issueSignupChallenge(elsewhere, slug, new Date(Date.now() - 5_000));
    await expect(
      protectedSignUp(anon, body('foreign'), { token: foreign.token, number: solve(foreign) }),
    ).rejects.toMatchObject({ code: 'signup.token_invalid' });
    await expect(
      protectedSignUp(anon, body('badpow'), { token: good.token, number: good.number + 1 }),
    ).rejects.toMatchObject({ code: 'signup.pow_invalid' });
  });

  it('refuses a replayed proof, but lets a human retry after a validation failure', async () => {
    const p = proof(5_000);
    await protectedSignUp(anon, body('once'), p);
    await expect(protectedSignUp(anon, body('twice'), p)).rejects.toMatchObject({
      code: 'signup.token_replayed',
    });

    // Email already registered -> 409, claim released, same token works for a corrected email.
    const q = proof(5_000);
    await expect(protectedSignUp(anon, body('human'), q)).rejects.toMatchObject({
      code: 'member.email_taken',
    });
    const r = await protectedSignUp(anon, body('retry'), q);
    expect(r.status).toBe('PENDING_APPROVAL');
  });

  it('caps pending applications per address, counting +aliases', async () => {
    const mail = (alias: string) => ({ email: `cap${alias}-${stamp}@spam.test` });
    for (let i = 0; i < MAX_PENDING_PER_EMAIL; i++) {
      await protectedSignUp(anon, body(`cap${i}`, mail(`+${i}`)), proof(5_000));
    }
    await expect(
      protectedSignUp(anon, body('capx', mail('+x')), proof(5_000)),
    ).rejects.toMatchObject({ code: 'signup.too_many_pending' });
  });

  it('limits attempts per email per day', async () => {
    const email = `flood-${stamp}@spam.test`;
    const codes: string[] = [];
    for (let i = 0; i < 7; i++) {
      try {
        await protectedSignUp(anon, body('flood', { email }), proof(5_000));
        // A second success for the same address is a conflict next time; either way it counts as an attempt.
      } catch (error) {
        codes.push((error as { code: string }).code);
      }
    }
    expect(codes).toContain('rate_limited');
    await getRedis()
      .keys(`signup-email:${t.tenant.id}:*`)
      .then((k) => (k.length ? getRedis().del(...k) : 0));
  });

  it('bulk-dismisses pending spam silently (reject or trash) and skips decided ones', async () => {
    const pending = await systemClient().member.findMany({
      where: { tenantId: t.tenant.id, status: 'PENDING_APPROVAL' },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(pending.length).toBeGreaterThanOrEqual(4);
    const [a, b, c] = pending;
    const rejectionMails = () =>
      systemClient().emailMessage.count({
        where: { tenantId: t.tenant.id, template: 'member.rejected' },
      });
    const mailsBefore = await rejectionMails();
    const r1 = await dismissApplications(t.boardCtx, { ids: [a!.id, b!.id], action: 'REJECT' });
    expect(r1).toEqual({ dismissed: 2, skipped: 0 });
    const r2 = await dismissApplications(t.boardCtx, { ids: [a!.id, c!.id], action: 'DELETE' });
    expect(r2).toEqual({ dismissed: 1, skipped: 1 });
    const rows = await systemClient().member.findMany({
      where: { id: { in: [a!.id, b!.id, c!.id] } },
      select: { id: true, status: true, deletedAt: true },
    });
    expect(rows.find((m) => m.id === a!.id)).toMatchObject({ status: 'REJECTED', deletedAt: null });
    expect(rows.find((m) => m.id === c!.id)).toMatchObject({ status: 'REJECTED' });
    expect(rows.find((m) => m.id === c!.id)!.deletedAt).not.toBeNull();
    await expect(
      dismissApplications(t.memberCtx(t.boardMemberId), { ids: [a!.id], action: 'REJECT' }),
    ).rejects.toBeTruthy();
    expect(await rejectionMails()).toBe(mailsBefore);
  });
});
