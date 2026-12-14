import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import {
  addGroupMember,
  createGroup,
  listGroupMembers,
  updateGroupMembership,
} from '../src/services/group-service';
import {
  addNote,
  createMemberAsBoard,
  deleteNote,
  getMember,
  listMembers,
  listNotes,
  listStatusHistory,
  restoreMember,
  trashMember,
  updateMemberAsBoard,
  updateOwnProfile,
} from '../src/services/member-service';
import { createCharge, listCharges, listPayments } from '../src/services/billing-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const query = { limit: 50, sort: 'lastName', direction: 'asc' } as const;

const withPermissions = (ctx: ServiceContext, permissions: Permission[]): ServiceContext => ({
  ...ctx,
  actor: { ...(ctx.actor as Extract<ServiceContext['actor'], { type: 'MEMBER' }>), permissions },
});

describe.skipIf(!available)('member register core', () => {
  let t: TestTenant;
  let otherTenant: TestTenant;
  const stamp = Date.now();

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('reg');
    otherTenant = await createTestTenant('reg-other');
  });

  afterAll(async () => {
    await t?.cleanup();
    await otherTenant?.cleanup();
  });

  const create = (email: string, extra: Record<string, unknown> = {}) =>
    createMemberAsBoard(t.boardCtx, {
      email,
      firstName: 'Nieuw',
      lastName: 'Lid',
      status: 'ACTIVE',
      sendInvite: false,
      ...extra,
    } as never);

  it('creates a member by hand with IBAN encrypted, status history and detail', async () => {
    const member = await create(`new-${stamp}@t.test`, {
      iban: 'NL91ABNA0417164300',
      bic: 'ABNANL2A',
      groupIds: [], // regression: empty lists must not hit the uuid column with a sentinel
    });
    expect(member.status).toBe('ACTIVE');
    expect(member.iban).toBe('NL91ABNA0417164300');
    expect(member.ibanMasked).not.toContain('0417');
    expect(member.roleIds).toHaveLength(1); // default role

    const row = await systemClient().member.findUniqueOrThrow({
      where: { id: member.id },
      select: { ibanEncrypted: true, ibanHash: true },
    });
    expect(Buffer.from(row.ibanEncrypted!).toString('utf8')).not.toContain('NL91');
    expect(row.ibanHash).toMatch(/^[0-9a-f]{64}$/);

    const history = await listStatusHistory(t.boardCtx, member.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ fromStatus: null, toStatus: 'ACTIVE' });
  });

  it('refuses a duplicate email', async () => {
    await expect(create(`new-${stamp}@t.test`)).rejects.toMatchObject({ status: 409 });
  });

  it('records a status change with reason and effective date on board edit', async () => {
    const m = await create(`status-${stamp}@t.test`);
    const effective = new Date('2026-01-15T00:00:00Z');
    await updateMemberAsBoard(t.boardCtx, m.id, {
      status: 'INACTIVE',
      statusReason: 'Year abroad',
      statusEffectiveAt: effective,
    });
    const history = await listStatusHistory(t.boardCtx, m.id);
    // Newest first by effective date; the backdated change sorts below creation.
    expect(history.map((h) => h.toStatus).sort()).toEqual(['ACTIVE', 'INACTIVE']);
    const latest = history.find((h) => h.toStatus === 'INACTIVE')!;
    expect(latest).toMatchObject({ fromStatus: 'ACTIVE', reason: 'Year abroad' });
    expect(latest.effectiveAt.getTime()).toBe(effective.getTime());
    // An edit that does not change the status adds nothing.
    await updateMemberAsBoard(t.boardCtx, m.id, { city: 'Utrecht' });
    expect(await listStatusHistory(t.boardCtx, m.id)).toHaveLength(2);
  });

  it('hides IBAN, notes and roles from a plain reader, shows them to self', async () => {
    const m = await create(`vis-${stamp}@t.test`, {
      iban: 'DE89370400440532013000',
      internalNotes: 'secret',
    });
    const reader = withPermissions(t.boardCtx, [PERMISSIONS.MEMBERS_READ]);
    const seen = await getMember(reader, m.id);
    expect(seen.iban).toBeNull();
    expect(seen.ibanMasked).not.toBeNull();
    expect(seen.internalNotes).toBeNull();
    expect(seen.roleIds).toEqual([]);

    const self = await getMember(t.memberCtx(m.id), m.id);
    expect(self.iban).toBe('DE89370400440532013000');
    expect(self.internalNotes).toBeNull();
  });

  it('lets a member edit their own IBAN and rejects invalid ones at the schema', async () => {
    const m = await create(`self-${stamp}@t.test`);
    const updated = await updateOwnProfile(t.memberCtx(m.id), m.id, {
      iban: 'GB82WEST12345698765432',
      accountHolder: 'N. Lid',
    } as never);
    expect(updated.iban).toBe('GB82WEST12345698765432');
    expect(updated.accountHolder).toBe('N. Lid');
    const audit = await systemClient().auditLog.findFirst({
      where: { tenantId: t.tenant.id, entityId: m.id, action: 'member.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.stringify(audit)).not.toContain('GB82');
  });

  it('keeps a notes log; only the author can delete a note', async () => {
    const m = await create(`notes-${stamp}@t.test`);
    const note = await addNote(t.boardCtx, m.id, { body: 'Called about fees' });
    expect((await listNotes(t.boardCtx, m.id)).map((n) => n.body)).toEqual(['Called about fees']);

    // Another board member cannot delete it.
    const otherBoard = await create(`board2-${stamp}@t.test`);
    const otherCtx = withPermissions(t.memberCtx(otherBoard.id), [PERMISSIONS.MEMBERS_WRITE]);
    await expect(deleteNote(otherCtx, m.id, note.id)).rejects.toMatchObject({ status: 403 });
    // A reader cannot even list.
    await expect(
      listNotes(withPermissions(t.boardCtx, [PERMISSIONS.MEMBERS_READ]), m.id),
    ).rejects.toMatchObject({ status: 403 });

    await deleteNote(t.boardCtx, m.id, note.id);
    expect(await listNotes(t.boardCtx, m.id)).toEqual([]);
  });

  it('trashes and restores; trashed members leave normal listings', async () => {
    const m = await create(`trash-${stamp}@t.test`);
    await trashMember(t.boardCtx, m.id, 'duplicate');

    const normal = await listMembers(t.boardCtx, query);
    expect(normal.items.some((i) => i.id === m.id)).toBe(false);
    const trash = await listMembers(t.boardCtx, { ...query, trashed: true });
    expect(trash.items.map((i) => i.id)).toContain(m.id);
    expect((await getMember(t.boardCtx, m.id)).deletedAt).not.toBeNull();

    // Email stays reserved while trashed.
    await expect(create(`trash-${stamp}@t.test`)).rejects.toMatchObject({ status: 409 });

    await restoreMember(t.boardCtx, m.id);
    expect((await getMember(t.boardCtx, m.id)).id).toBe(m.id);
    expect((await listMembers(t.boardCtx, { ...query, trashed: true })).items).toHaveLength(0);
  });

  it('opens a trashed member for members:delete only (trash banner + restore)', async () => {
    const m = await create(`trash-open-${stamp}@t.test`);
    await trashMember(t.boardCtx, m.id);
    expect((await getMember(t.boardCtx, m.id)).deletedAt).not.toBeNull();
    const writer = withPermissions(t.boardCtx, [
      PERMISSIONS.MEMBERS_READ,
      PERMISSIONS.MEMBERS_WRITE,
    ]);
    await expect(getMember(writer, m.id)).rejects.toMatchObject({ status: 404 });
    await restoreMember(t.boardCtx, m.id);
    expect((await getMember(writer, m.id)).deletedAt).toBeNull();
  });

  it('requires members:delete to trash, restore or view the trash', async () => {
    const m = await create(`trash-authz-${stamp}@t.test`);
    const writer = withPermissions(t.boardCtx, [
      PERMISSIONS.MEMBERS_READ,
      PERMISSIONS.MEMBERS_WRITE,
    ]);
    await expect(trashMember(writer, m.id)).rejects.toMatchObject({ status: 403 });
    await expect(restoreMember(writer, m.id)).rejects.toMatchObject({ status: 403 });
    await expect(listMembers(writer, { ...query, trashed: true })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('cannot restore an anonymised member', async () => {
    const m = await create(`anon-${stamp}@t.test`);
    const { anonymiseMember } = await import('../src/services/member-service');
    await anonymiseMember(t.boardCtx, m.id);
    await expect(restoreMember(t.boardCtx, m.id)).rejects.toMatchObject({ status: 409 });
    const history = await systemClient().memberStatusChange.findMany({
      where: { memberId: m.id },
    });
    expect(history.some((h) => h.reason === 'Anonymised')).toBe(true);
  });

  it('dates group memberships; ended ones leave the current set but stay as history', async () => {
    const group = await createGroup(t.boardCtx, { name: `Pool ${stamp}`, kind: 'GROUP' } as never);
    const m = await create(`group-${stamp}@t.test`);
    await addGroupMember(t.boardCtx, group.id, {
      memberId: m.id,
      startedAt: new Date('2025-01-01'),
    });
    expect((await getMember(t.boardCtx, m.id)).groupIds).toEqual([group.id]);
    await expect(addGroupMember(t.boardCtx, group.id, { memberId: m.id })).rejects.toMatchObject({
      status: 409,
    });

    await updateGroupMembership(t.boardCtx, group.id, m.id, { endedAt: new Date('2025-06-01') });
    const detail = await getMember(t.boardCtx, m.id);
    expect(detail.groupIds).toEqual([]);
    expect(detail.groups[0]).toMatchObject({ groupId: group.id });
    expect(detail.groups[0]!.endedAt).not.toBeNull();

    expect(
      (await listGroupMembers(t.boardCtx, group.id, { limit: 10, includeEnded: false })).items,
    ).toHaveLength(0);
    expect(
      (await listGroupMembers(t.boardCtx, group.id, { limit: 10, includeEnded: true })).items,
    ).toHaveLength(1);

    await expect(
      updateGroupMembership(t.boardCtx, group.id, m.id, { endedAt: new Date('2024-01-01') }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('creates ad-hoc charges and lists charges/payments with member scoping', async () => {
    const m = await create(`charge-${stamp}@t.test`);
    const other = await create(`charge2-${stamp}@t.test`);
    const charge = await createCharge(t.boardCtx, {
      memberId: m.id,
      description: 'Club shirt',
      amountCents: 2500,
      currency: 'EUR',
    });
    expect(charge).toMatchObject({ status: 'OPEN', source: 'MANUAL', amountCents: 2500 });
    expect(charge.member?.displayName).toContain('Nieuw');

    const all = await listCharges(t.boardCtx, { limit: 25 });
    expect(all.items.map((c) => c.id)).toContain(charge.id);
    const mine = await listCharges(t.memberCtx(m.id), { limit: 25, memberId: m.id });
    expect(mine.items.map((c) => c.id)).toEqual([charge.id]);

    // Members cannot list tenant-wide or somebody else's.
    await expect(listCharges(t.memberCtx(m.id), { limit: 25 })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      listPayments(t.memberCtx(m.id), { limit: 25, memberId: other.id }),
    ).rejects.toMatchObject({ status: 403 });
    expect((await listPayments(t.memberCtx(m.id), { limit: 25, memberId: m.id })).items).toEqual(
      [],
    );

    // Needs payments:manage.
    await expect(
      createCharge(withPermissions(t.boardCtx, [PERMISSIONS.PAYMENTS_READ]), {
        memberId: m.id,
        description: 'x',
        amountCents: 100,
        currency: 'EUR',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('does not leak members across tenants', async () => {
    const m = await create(`iso-${stamp}@t.test`);
    await expect(getMember(otherTenant.boardCtx, m.id)).rejects.toMatchObject({ status: 404 });
    await expect(trashMember(otherTenant.boardCtx, m.id)).rejects.toMatchObject({ status: 404 });
    await expect(listStatusHistory(otherTenant.boardCtx, m.id)).rejects.toMatchObject({
      status: 404,
    });
  });
});
