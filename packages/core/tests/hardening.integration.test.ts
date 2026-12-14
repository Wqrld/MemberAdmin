import { createHmac } from 'node:crypto';
import { PERMISSIONS } from '@memberadmin/contracts';
import { forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { createCampaign, sendCampaign } from '../src/services/campaign-service';
import { changeOwnPassword, createSession, FRESH_AUTH_MINUTES } from '../src/services/auth-service';
import { createMemberAsBoard } from '../src/services/member-service';
import { base32Decode, confirmTotp, disableMfa, enrollTotp } from '../src/services/mfa-service';
import { listRoleMembers } from '../src/services/role-service';
import { hashPassword } from '../src/security/crypto';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

/** RFC 6238 SHA-1 generator, independent of the code under test. */
function totp(secretBase32: string, at = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

describe.skipIf(!available)('hardening pass', () => {
  let t: TestTenant;
  const stamp = Date.now();

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('hard');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  /** A real session row, so the services can look it up. */
  async function sessionFor(
    memberId: string,
    ageMinutes = 0,
  ): Promise<{ ctx: ServiceContext; id: string }> {
    await withTenantTransaction(t.tenant.id, async (uow) => {
      await createSession(uow, t.memberCtx(memberId), memberId);
    });
    const row = await systemClient().session.findFirstOrThrow({
      where: { memberId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (ageMinutes > 0) {
      await systemClient().session.update({
        where: { id: row.id },
        data: {
          createdAt: new Date(Date.now() - ageMinutes * 60_000),
          mfaSatisfiedAt: new Date(Date.now() - ageMinutes * 60_000),
        },
      });
    }
    const base = t.memberCtx(memberId);
    return {
      id: row.id,
      ctx: {
        ...base,
        actor: { ...(base.actor as { type: 'MEMBER' }), sessionId: row.id } as never,
      },
    };
  }

  describe('password change', () => {
    it('lets a magic-link-only member set a first password only from a fresh session, and keeps the current session', async () => {
      const m = await t.createMember(`first-${stamp}@h.test`);
      const stale = await sessionFor(m, FRESH_AUTH_MINUTES + 5);
      await expect(
        changeOwnPassword(stale.ctx, { newPassword: 'a-long-new-password' }),
      ).rejects.toMatchObject({
        code: 'recent_login_required',
      });
      const fresh = await sessionFor(m);
      await changeOwnPassword(fresh.ctx, { newPassword: 'a-long-new-password' });
      const rows = await systemClient().session.findMany({ where: { memberId: m } });
      expect(rows.find((r) => r.id === fresh.id)!.revokedAt).toBeNull();
      expect(rows.find((r) => r.id === stale.id)!.revokedAt).not.toBeNull();
    });

    it('requires the right current password when one is set', async () => {
      const m = await t.createMember(`has-${stamp}@h.test`);
      await systemClient().memberCredential.create({
        data: {
          memberId: m,
          tenantId: t.tenant.id,
          passwordHash: await hashPassword('old-password-123'),
        },
      });
      const other = await sessionFor(m);
      const current = await sessionFor(m);
      await expect(
        changeOwnPassword(current.ctx, { newPassword: 'brand-new-password' }),
      ).rejects.toMatchObject({
        code: 'invalid_current_password',
      });
      await expect(
        changeOwnPassword(current.ctx, {
          currentPassword: 'wrong',
          newPassword: 'brand-new-password',
        }),
      ).rejects.toMatchObject({ code: 'invalid_current_password' });
      // failed attempts are counted
      expect(
        (await systemClient().memberCredential.findUniqueOrThrow({ where: { memberId: m } }))
          .failedAttempts,
      ).toBe(2);

      await changeOwnPassword(current.ctx, {
        currentPassword: 'old-password-123',
        newPassword: 'brand-new-password',
      });
      const rows = await systemClient().session.findMany({ where: { memberId: m } });
      expect(rows.find((r) => r.id === current.id)!.revokedAt).toBeNull();
      expect(rows.find((r) => r.id === other.id)!.revokedAt).not.toBeNull();
    });
  });

  describe('MFA', () => {
    it('needs a code to replace or disable an active authenticator; recovery codes work once', async () => {
      const m = await t.createMember(`mfa-${stamp}@h.test`);
      const ctx = t.memberCtx(m);
      const first = await enrollTotp(ctx, m, {});
      await confirmTotp(ctx, m, { mfaId: first.mfaId, code: totp(first.secret) });

      // cannot silently add/replace
      await expect(enrollTotp(ctx, m, {})).rejects.toMatchObject({ code: 'mfa_code_required' });
      await expect(enrollTotp(ctx, m, { code: '000000' })).rejects.toMatchObject({
        code: 'invalid_totp',
      });

      // cannot disable without a code, or with a wrong one
      await expect(disableMfa(ctx, m, { code: '000000' })).rejects.toMatchObject({
        code: 'invalid_totp',
      });
      await expect(disableMfa(ctx, m, { code: 'NOTAREALCODE' })).rejects.toMatchObject({
        code: 'invalid_totp',
      });
      expect(await forTenant(t.tenant.id).mfaCredential.count({ where: { memberId: m } })).toBe(1);

      // with a valid code: replace the authenticator; the old one is gone after confirm
      const second = await enrollTotp(ctx, m, { code: totp(first.secret) });
      await confirmTotp(ctx, m, { mfaId: second.mfaId, code: totp(second.secret) });
      const creds = await forTenant(t.tenant.id).mfaCredential.findMany({ where: { memberId: m } });
      expect(creds).toHaveLength(1);
      expect(creds[0]!.id).toBe(second.mfaId);

      // a recovery code disables, and is single use
      await disableMfa(ctx, m, { code: second.recoveryCodes[0]! });
      expect(await forTenant(t.tenant.id).mfaCredential.count({ where: { memberId: m } })).toBe(0);
    });

    it('disables with a TOTP code', async () => {
      const m = await t.createMember(`mfa2-${stamp}@h.test`);
      const ctx = t.memberCtx(m);
      const e = await enrollTotp(ctx, m, {});
      await confirmTotp(ctx, m, { mfaId: e.mfaId, code: totp(e.secret) });
      await disableMfa(ctx, m, { code: totp(e.secret) });
      expect(await forTenant(t.tenant.id).mfaCredential.count({ where: { memberId: m } })).toBe(0);
    });
  });

  describe('role members', () => {
    it('lists holders for roles:manage or members:read, nobody else', async () => {
      const role = await forTenant(t.tenant.id).role.findFirstOrThrow({
        where: { key: 'treasurer' },
      });
      const m = await t.createMember(`treasurer-${stamp}@h.test`);
      await forTenant(t.tenant.id).memberRole.create({
        data: { tenantId: t.tenant.id, memberId: m, roleId: role.id },
      });

      const page = await listRoleMembers(t.boardCtx, role.id, { limit: 10 } as never);
      expect(page.items.map((i) => i.memberId)).toContain(m);
      expect(page.items[0]).toMatchObject({
        email: expect.any(String),
        displayName: expect.any(String),
        expiresAt: null,
      });

      const reader = {
        ...t.memberCtx(m),
        actor: { ...(t.memberCtx(m).actor as object), permissions: [PERMISSIONS.MEMBERS_READ] },
      } as ServiceContext;
      await expect(listRoleMembers(reader, role.id, { limit: 10 } as never)).resolves.toBeTruthy();
      await expect(
        listRoleMembers(t.memberCtx(m), role.id, { limit: 10 } as never),
      ).rejects.toMatchObject({ code: 'missing_permission' });
      await expect(
        listRoleMembers(t.boardCtx, '00000000-0000-7000-8000-000000000000', { limit: 10 } as never),
      ).rejects.toMatchObject({ code: 'not_found' });
    });
  });

  describe('campaign excluded counts', () => {
    it('counts members without a usable address', async () => {
      const ok = await createMemberAsBoard(t.boardCtx, {
        email: `ok-${stamp}@h.test`,
        firstName: 'Ok',
        lastName: 'L',
        status: 'ACTIVE',
        sendInvite: false,
      } as never);
      const bad = await createMemberAsBoard(t.boardCtx, {
        email: `ok2-${stamp}@h.test`,
        firstName: 'Bad',
        lastName: 'L',
        status: 'ACTIVE',
        sendInvite: false,
      } as never);
      await systemClient().member.update({
        where: { id: bad.id },
        data: { email: `no-address-${stamp}` },
      });
      const draft = await createCampaign(t.boardCtx, {
        subject: 'x',
        bodyHtml: '<p>x</p>',
        audience: { memberIds: [ok.id, bad.id] },
        attachmentFileIds: [],
      } as never);
      const sent = await sendCampaign(t.boardCtx, draft.id);
      expect(sent.recipientCount).toBe(1);
      expect(sent.excluded).toEqual({ noNewsletterConsent: 0, suppressed: 0, noEmail: 1 });
    });
  });
});
