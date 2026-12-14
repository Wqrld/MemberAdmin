import { DEFAULT_FIELD_POLICY, type FieldPolicy } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { createPerson, updatePerson } from '../src/public-api/service';
import {
  createMemberAsBoard,
  getFieldPolicyView,
  getTenantBootstrap,
  signUp,
  updateFieldPolicy,
  updateMemberAsBoard,
  updateOwnProfile,
} from '../src';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

describe.skipIf(!available)('association field policy', () => {
  let t: TestTenant;
  let anon: ServiceContext;
  let n = 0;
  const email = (tag: string) => `${tag}-${++n}@policy.test`;
  const setPolicy = (changes: Partial<FieldPolicy>) =>
    updateFieldPolicy(t.boardCtx, { fields: { ...DEFAULT_FIELD_POLICY, ...changes } });
  const row = (id: string) => systemClient().member.findFirstOrThrow({ where: { id } });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('policy');
    anon = { ...t.boardCtx, actor: { type: 'ANONYMOUS', label: 'anonymous' } } as ServiceContext;
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  const signup = (extra: Record<string, unknown> = {}) =>
    signUp(anon, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: email('ada'),
      ...extra,
    } as never);

  it('behaves as before until the board changes something', async () => {
    const { memberId } = await signup({ phone: '0612345678', city: 'Leiden', pronouns: 'she/her' });
    const m = await row(memberId);
    expect(m.phone).toBe('0612345678');
    // Address and pronouns are not asked at sign-up by default: a posted value is not stored.
    expect(m.city).toBeNull();
    expect(m.pronouns).toBeNull();
    expect((await getTenantBootstrap(t.tenant)).memberFields).toEqual(DEFAULT_FIELD_POLICY);
  });

  it('only lets the people who manage settings change it, and audits the change', async () => {
    const memberId = await t.createMember(email('plain'));
    await expect(
      updateFieldPolicy(t.memberCtx(memberId), { fields: DEFAULT_FIELD_POLICY }),
    ).rejects.toMatchObject({ status: 403 });

    await setPolicy({ phone: 'REQUIRED' });
    const audit = await systemClient().auditLog.findFirstOrThrow({
      where: { tenantId: t.tenant.id, action: 'tenant.member_fields_updated' },
    });
    expect(audit.before).toEqual({ phone: 'OPTIONAL' });
    expect(audit.after).toEqual({ phone: 'REQUIRED' });
    expect((await getFieldPolicyView(t.boardCtx)).fields.phone).toBe('REQUIRED');
    expect((await getTenantBootstrap(t.tenant)).memberFields.phone).toBe('REQUIRED');

    // An unchanged save writes nothing.
    const before = await systemClient().auditLog.count({
      where: { tenantId: t.tenant.id, action: 'tenant.member_fields_updated' },
    });
    await setPolicy({ phone: 'REQUIRED' });
    expect(
      await systemClient().auditLog.count({
        where: { tenantId: t.tenant.id, action: 'tenant.member_fields_updated' },
      }),
    ).toBe(before);
  });

  it('rejects a sign-up that misses a required field', async () => {
    await setPolicy({ phone: 'REQUIRED' });
    await expect(signup()).rejects.toMatchObject({
      code: 'validation_failed',
      details: [{ path: 'phone' }],
    });
    await expect(signup({ phone: '  ' })).rejects.toMatchObject({ code: 'validation_failed' });
    const { memberId } = await signup({ phone: '0612345678' });
    expect((await row(memberId)).phone).toBe('0612345678');
  });

  it('stores the address once the association asks for it at sign-up', async () => {
    await setPolicy({ address: 'REQUIRED' });
    await expect(signup({ addressLine1: 'Kade 1' })).rejects.toMatchObject({
      details: expect.arrayContaining([{ path: 'postalCode', message: expect.any(String) }]),
    });
    const { memberId } = await signup({
      addressLine1: 'Kade 1',
      postalCode: '2311 AA',
      city: 'Leiden',
      country: 'NL',
    });
    expect(await row(memberId)).toMatchObject({
      addressLine1: 'Kade 1',
      city: 'Leiden',
      country: 'NL',
    });
  });

  it('never stores a field that is switched off, however it arrives', async () => {
    await setPolicy({ phone: 'OFF', dateOfBirth: 'OFF' });

    const signedUp = await signup({ phone: '0612345678', dateOfBirth: new Date('2000-01-01') });
    expect(await row(signedUp.memberId)).toMatchObject({ phone: null, dateOfBirth: null });

    const byBoard = await createMemberAsBoard(t.boardCtx, {
      firstName: 'Bo',
      lastName: 'Ard',
      email: email('board-made'),
      status: 'ACTIVE',
      phone: '0612345678',
      sendInvite: false,
    } as never);
    expect((await row(byBoard.id)).phone).toBeNull();

    const viaApi = await createPerson(t.boardCtx, {
      firstName: 'Api',
      lastName: 'Person',
      email: email('api'),
      status: 'ACTIVE',
      phone: '0612345678',
    } as never);
    expect((await row(viaApi.id as string)).phone).toBeNull();

    await updateOwnProfile(t.memberCtx(byBoard.id), byBoard.id, { phone: '0699999999' } as never);
    await updateMemberAsBoard(t.boardCtx, byBoard.id, { phone: '0699999999' } as never);
    await updatePerson(t.boardCtx, byBoard.id, { phone: '0699999999' } as never);
    expect((await row(byBoard.id)).phone).toBeNull();
  });

  it('keeps existing values when a field is switched off, and counts them', async () => {
    const memberId = await t.createMember(email('keeper'));
    await systemClient().member.update({
      where: { id: memberId },
      data: { institution: 'Universiteit Leiden' },
    });
    await setPolicy({ institution: 'OFF' });
    expect((await row(memberId)).institution).toBe('Universiteit Leiden');

    // An unrelated edit does not wipe it either.
    await updateOwnProfile(t.memberCtx(memberId), memberId, { city: 'Delft' } as never);
    expect((await row(memberId)).institution).toBe('Universiteit Leiden');

    const view = await getFieldPolicyView(t.boardCtx);
    expect(view.filledCounts.institution).toBeGreaterThanOrEqual(1);
    expect(view.totalMembers).toBeGreaterThanOrEqual(view.filledCounts.institution);
  });

  it('does not let an edit empty a required field, but does not demand one that was never filled', async () => {
    await setPolicy({ studentNumber: 'REQUIRED' });
    const empty = await t.createMember(email('empty'));
    await updateOwnProfile(t.memberCtx(empty), empty, { city: 'Delft' } as never);

    const filled = await t.createMember(email('filled'));
    await systemClient().member.update({
      where: { id: filled },
      data: { studentNumber: 's1234567' },
    });
    await expect(
      updateOwnProfile(t.memberCtx(filled), filled, { studentNumber: null } as never),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      updateMemberAsBoard(t.boardCtx, filled, { studentNumber: '' } as never),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await updateOwnProfile(t.memberCtx(filled), filled, { studentNumber: 's7654321' } as never);
    expect((await row(filled)).studentNumber).toBe('s7654321');
  });

  it('requires required fields when the board or an integration creates a member', async () => {
    await setPolicy({ emergencyContact: 'REQUIRED' });
    await expect(
      createMemberAsBoard(t.boardCtx, {
        firstName: 'No',
        lastName: 'Contact',
        email: email('nocontact'),
        status: 'ACTIVE',
        sendInvite: false,
      } as never),
    ).rejects.toMatchObject({ code: 'validation_failed' });
  });
});
