import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { getPayment } from '../src/services/billing-service';
import { runBulkAction } from '../src/services/bulk-service';
import {
  addCommitteeMember,
  createCommittee,
  getCommittee,
  listCommittees,
  updateCommitteeMember,
} from '../src/services/committee-service';
import { listBillingRunItems } from '../src/services/dues-service';
import { createGroup, getGroup, listGroups } from '../src/services/group-service';
import { createInvoice, listInvoices } from '../src/services/invoice-service';
import { createMemberAsBoard, getMember, signUp } from '../src/services/member-service';
import { createTier, listTiers } from '../src/services/tier-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

const as = (ctx: ServiceContext, permissions: Permission[]): ServiceContext => ({
  ...ctx,
  actor: { ...(ctx.actor as Extract<ServiceContext['actor'], { type: 'MEMBER' }>), permissions },
});

describe.skipIf(!available)('B5 follow-ups F15-F22', () => {
  let t: TestTenant;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@fu.test`;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('fu');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('F15 group detail and member counts on groups and committees', async () => {
    const group = await createGroup(t.boardCtx, { kind: 'GROUP', name: 'G1' });
    expect(group.memberCount).toBe(0);
    const m1 = await createMemberAsBoard(t.boardCtx, {
      email: email('g1'),
      firstName: 'G',
      lastName: 'One',
      status: 'ACTIVE',
      sendInvite: false,
      groupIds: [group.id],
    });
    await createMemberAsBoard(t.boardCtx, {
      email: email('g2'),
      firstName: 'G',
      lastName: 'Two',
      status: 'ACTIVE',
      sendInvite: false,
      groupIds: [group.id],
    });
    expect((await getGroup(t.boardCtx, group.id)).memberCount).toBe(2);
    expect(
      (await listGroups(t.boardCtx, { limit: 50 })).items.find((g) => g.id === group.id)
        ?.memberCount,
    ).toBe(2);
    await expect(getGroup(as(t.boardCtx, []), group.id)).rejects.toThrow(/members:read/);

    const committee = await createCommittee(t.boardCtx, { name: 'C1' });
    expect(committee.memberCount).toBe(0);
    await addCommitteeMember(t.boardCtx, committee.id, { memberId: m1.id, role: 'MEMBER' });
    expect(
      (await listCommittees(t.boardCtx, { limit: 50, includeArchived: false })).items[0]!
        .memberCount,
    ).toBe(1);
    expect((await getCommittee(t.boardCtx, committee.id)).memberCount).toBe(1);
  });

  it('F16 committee seats take dates and a member can change role', async () => {
    const committee = await createCommittee(t.boardCtx, { name: 'C2' });
    const id = await t.createMember(email('seat'));
    const future = new Date(Date.now() + 365 * 86_400_000);
    await addCommitteeMember(t.boardCtx, committee.id, {
      memberId: id,
      role: 'MEMBER',
      endedAt: future,
    });
    let seat = (await getCommittee(t.boardCtx, committee.id)).members[0]!;
    expect(seat.endedAt?.getTime()).toBe(future.getTime());

    await updateCommitteeMember(t.boardCtx, committee.id, id, { role: 'TREASURER' });
    seat = (await getCommittee(t.boardCtx, committee.id)).members[0]!;
    expect(seat.role).toBe('TREASURER');
    await updateCommitteeMember(t.boardCtx, committee.id, id, { endedAt: null });
    expect((await getCommittee(t.boardCtx, committee.id)).members[0]!.endedAt).toBeNull();

    await expect(
      updateCommitteeMember(t.boardCtx, committee.id, id, {
        startedAt: new Date(),
        endedAt: new Date(Date.now() - 1e9),
      }),
    ).rejects.toThrow(/before the start/);
    await expect(
      updateCommitteeMember(t.boardCtx, committee.id, await t.createMember(email('nobody')), {
        role: 'CHAIR',
      }),
    ).rejects.toThrow(/not found/i);
    await expect(
      updateCommitteeMember(as(t.boardCtx, [PERMISSIONS.COMMITTEES_READ]), committee.id, id, {
        role: 'CHAIR',
      }),
    ).rejects.toThrow(/committees:write/);
  });

  it('F17 application motivation on MemberDetail (self and board only)', async () => {
    const tier = await createTier(t.boardCtx, {
      name: 'T',
      priceCents: 100,
      currency: 'EUR',
      billingInterval: 'YEARLY',
      selfServe: true,
      requiresApproval: true,
      requiresStudentVerification: false,
      position: 0,
    });
    const res = await signUp(
      { tenant: t.tenant, actor: { type: 'ANONYMOUS', label: 'a' }, requestId: 'r' },
      {
        email: email('mot'),
        firstName: 'M',
        lastName: 'Ot',
        tierId: tier.id,
        motivation: 'I love it',
        acceptTerms: true,
      },
    );
    const asBoard = await getMember(t.boardCtx, res.memberId);
    expect(asBoard.application).toMatchObject({
      motivation: 'I love it',
      decision: 'PENDING',
      requestedTierId: tier.id,
    });
    const reader = await getMember(as(t.boardCtx, [PERMISSIONS.MEMBERS_READ]), res.memberId);
    expect(reader.application).toBeNull();
    const own = await getMember(t.memberCtx(res.memberId), res.memberId);
    expect(own.application?.motivation).toBe('I love it');
  });

  it('F18 bulk skipped entries carry the display name', async () => {
    const m = await createMemberAsBoard(t.boardCtx, {
      email: email('bulk'),
      firstName: 'Bulk',
      lastName: 'Skip',
      status: 'ACTIVE',
      sendInvite: false,
    });
    const result = await runBulkAction(t.boardCtx, {
      ids: [m.id],
      action: { kind: 'change_status', status: 'ACTIVE' },
      dryRun: false,
    } as never);
    expect(result.skipped[0]).toMatchObject({
      memberId: m.id,
      reason: 'unchanged',
      displayName: 'Bulk Skip',
    });
  });

  it('F19 tiers (including non-public) are readable with members:read', async () => {
    await createTier(t.boardCtx, {
      name: 'Hidden',
      priceCents: 1,
      currency: 'EUR',
      billingInterval: 'YEARLY',
      selfServe: false,
      requiresApproval: true,
      requiresStudentVerification: false,
      position: 1,
    });
    const seen = await listTiers(as(t.boardCtx, [PERMISSIONS.MEMBERS_READ]), {
      limit: 50,
      includeArchived: false,
    });
    expect(seen.items.some((x) => x.name === 'Hidden' && !x.selfServe)).toBe(true);
    await expect(
      listTiers(as(t.boardCtx, []), { limit: 50, includeArchived: false }),
    ).rejects.toThrow(/members:read/);
  });

  it('F20 invoice list carries payUrl (owner/manager only) and last collection date', async () => {
    const id = await t.createMember(email('inv'));
    await createInvoice(t.boardCtx, {
      memberId: id,
      lines: [{ description: 'Dues', quantity: 1, unitCents: 500 }],
      sendEmail: false,
    } as never);
    const manager = await listInvoices(t.boardCtx, { limit: 10, memberId: id } as never);
    expect(manager.items[0]!.payUrl).toContain('/api/pay/');
    expect(manager.items[0]!.lastCollectionDate).toBeNull();
    const own = await listInvoices(t.memberCtx(id), { limit: 10, memberId: id } as never);
    expect(own.items[0]!.payUrl).toContain('/api/pay/');
    const reader = await listInvoices(as(t.boardCtx, [PERMISSIONS.PAYMENTS_READ]), {
      limit: 10,
      memberId: id,
    } as never);
    expect(reader.items[0]!.payUrl).toBeNull();
  });

  it('F21 billing run items: invoices plus skipped members (first page only)', async () => {
    const id = await t.createMember(email('run'));
    const run = await systemClient().billingRun.create({
      data: {
        tenantId: t.tenant.id,
        periodKey: '2099',
        status: 'COMPLETED',
        skipped: [{ memberId: id, displayName: 'Run Er', reason: 'no_active_membership' }],
      },
      select: { id: true },
    });
    const inv = await createInvoice(t.boardCtx, {
      memberId: id,
      lines: [{ description: 'Run', quantity: 1, unitCents: 100 }],
      sendEmail: false,
    } as never);
    await systemClient().invoice.update({ where: { id: inv.id }, data: { billingRunId: run.id } });
    const first = await listBillingRunItems(t.boardCtx, run.id, { limit: 10 });
    expect(first.items.map((i) => i.id)).toEqual([inv.id]);
    expect(first.skipped[0]).toMatchObject({ displayName: 'Run Er' });
    await expect(listBillingRunItems(as(t.boardCtx, []), run.id, { limit: 10 })).rejects.toThrow(
      /payments:read/,
    );
  });

  it('F22 single payment: own or payments:read, otherwise not found', async () => {
    const owner = await t.createMember(email('payer'));
    const other = await t.createMember(email('other'));
    const payment = await systemClient().payment.create({
      data: {
        tenantId: t.tenant.id,
        memberId: owner,
        provider: 'BANK_TRANSFER',
        status: 'PAID',
        amountCents: 250,
        paidAt: new Date(),
      },
      select: { id: true },
    });
    expect((await getPayment(t.memberCtx(owner), payment.id)).amountCents).toBe(250);
    expect((await getPayment(as(t.boardCtx, [PERMISSIONS.PAYMENTS_READ]), payment.id)).id).toBe(
      payment.id,
    );
    await expect(getPayment(t.memberCtx(other), payment.id)).rejects.toThrow(/not found/i);
  });
});
