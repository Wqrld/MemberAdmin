import { ALL_MODULES_ON, PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { forTenant, systemClient } from '@memberadmin/database';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { getAttentionCounts } from '../src/services/attention-service';
import {
  approveExpenseClaim,
  createExpenseCategory,
  createExpenseClaim,
  getExpenseClaim,
  listExpenseCategories,
  listExpenseClaims,
  listOwnExpenseClaims,
  markExpenseClaimPaid,
  rejectExpenseClaim,
  resubmitExpenseClaim,
  returnExpenseClaim,
  updateExpenseCategory,
  updateExpenseClaim,
  withdrawExpenseClaim,
} from '../src/services/expense-service';
import { deleteFile, getFile, uploadFile } from '../src/services/file-service';
import { buildFullExportArchive } from '../src/services/full-export';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

const SUBMIT: Permission[] = [PERMISSIONS.EXPENSES_SUBMIT];
const MANAGE: Permission[] = [PERMISSIONS.EXPENSES_SUBMIT, PERMISSIONS.EXPENSES_MANAGE];
const IBAN = 'NL91ABNA0417164300';
const OTHER_IBAN = 'NL02RABO0123456789';

const as = (t: TestTenant, memberId: string, permissions: Permission[]): ServiceContext => ({
  tenant: t.tenant,
  requestId: 'test',
  actor: { type: 'MEMBER', memberId, label: 'Member', roles: [], permissions, sessionId: 'test' },
});

const today = () => new Date(new Date().toISOString().slice(0, 10));

describe.skipIf(!available)('expense claims', () => {
  let t: TestTenant;
  let other: TestTenant;
  let anna: string; // member
  let bram: string; // member
  let tess: string; // treasurer
  let tom: string; // second treasurer
  let annaCtx: ServiceContext;
  let bramCtx: ServiceContext;
  let tessCtx: ServiceContext;
  let tomCtx: ServiceContext;
  let categories: Awaited<ReturnType<typeof listExpenseCategories>>;
  const stamp = Date.now().toString(36);
  const year = new Date().getUTCFullYear();

  const receipt = async (ctx: ServiceContext, contentType = 'application/pdf') =>
    (
      await uploadFile(ctx, {
        purpose: 'RECEIPT',
        isPublic: false,
        filename: 'bon.pdf',
        contentType,
        body: Buffer.from('%PDF-1.4 receipt'),
      })
    ).id;

  const line = async (ctx: ServiceContext, amountCents: number, categoryIndex = 0) => ({
    spentOn: today(),
    description: `Line ${amountCents}`,
    categoryId: categories[categoryIndex]!.id,
    amountCents,
    receiptFileId: await receipt(ctx),
  });

  const submit = async (
    ctx: ServiceContext,
    memberId: string,
    extra: Record<string, unknown> = {},
  ) =>
    createExpenseClaim(ctx, memberId, {
      description: 'Club drinks',
      lines: [await line(ctx, 1250)],
      iban: IBAN,
      saveIbanToProfile: false,
      ...extra,
    });

  const emails = (memberId: string, template: string) =>
    forTenant(t.tenant.id).emailMessage.count({ where: { memberId, template } });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('expenses');
    other = await createTestTenant('expenses-other');
    anna = await t.createMember(`anna-${stamp}@exp.test`);
    bram = await t.createMember(`bram-${stamp}@exp.test`);
    tess = await t.createMember(`tess-${stamp}@exp.test`);
    tom = await t.createMember(`tom-${stamp}@exp.test`);
    annaCtx = as(t, anna, SUBMIT);
    bramCtx = as(t, bram, SUBMIT);
    tessCtx = as(t, tess, MANAGE);
    tomCtx = as(t, tom, MANAGE);
    // Tess holds the treasurer role in the database too: receipts she uploads count as a manager's.
    const role = await systemClient().role.findFirstOrThrow({
      where: { tenantId: t.tenant.id, key: 'treasurer' },
      select: { id: true },
    });
    await systemClient().memberRole.create({
      data: { tenantId: t.tenant.id, memberId: tess, roleId: role.id },
    });
    categories = await listExpenseCategories(annaCtx);
  });
  afterAll(async () => {
    await t?.cleanup();
    await other?.cleanup();
  });

  describe('categories', () => {
    it('seeds the defaults once, lazily', async () => {
      expect(categories.map((c) => c.name)).toEqual([
        'Boodschappen',
        'Materiaal',
        'Reiskosten',
        'Overig',
      ]);
      expect(await listExpenseCategories(tessCtx)).toHaveLength(4);
      expect(await forTenant(t.tenant.id).expenseCategory.count()).toBe(4);
    });

    it('needs a permission to read and expenses:manage to change', async () => {
      await expect(listExpenseCategories(as(t, anna, []))).rejects.toMatchObject({ status: 403 });
      await expect(createExpenseCategory(annaCtx, { name: 'Bar' })).rejects.toMatchObject({
        status: 403,
      });
    });

    it('creates, refuses duplicates, archives and restores', async () => {
      const bar = await createExpenseCategory(tessCtx, { name: 'Bar', ledgerCode: '4100' });
      expect(bar).toMatchObject({ name: 'Bar', ledgerCode: '4100', position: 4, archived: false });
      await expect(createExpenseCategory(tessCtx, { name: 'bar' })).rejects.toMatchObject({
        code: 'expense_category.duplicate',
      });
      await updateExpenseCategory(tessCtx, bar.id, { archived: true });
      expect((await listExpenseCategories(annaCtx)).map((c) => c.id)).not.toContain(bar.id);
      expect(
        (await listExpenseCategories(annaCtx, { includeArchived: true })).map((c) => c.id),
      ).not.toContain(bar.id);
      expect(
        (await listExpenseCategories(tessCtx, { includeArchived: true })).map((c) => c.id),
      ).toContain(bar.id);

      // An archived category cannot be used on a line.
      await expect(
        createExpenseClaim(annaCtx, anna, {
          description: 'x',
          iban: IBAN,
          saveIbanToProfile: false,
          lines: [{ ...(await line(annaCtx, 100)), categoryId: bar.id }],
        }),
      ).rejects.toMatchObject({ code: 'validation_failed' });

      const restored = await updateExpenseCategory(tessCtx, bar.id, {
        archived: false,
        name: 'Bar & keuken',
      });
      expect(restored).toMatchObject({ archived: false, name: 'Bar & keuken' });
      const audit = await forTenant(t.tenant.id).auditLog.findMany({
        where: { entityId: bar.id },
        select: { action: true },
      });
      expect(audit.map((a) => a.action).sort()).toEqual([
        'expense_category.archived',
        'expense_category.created',
        'expense_category.restored',
      ]);
    });
  });

  describe('member to manager flow', () => {
    it('needs a payout account: the profile IBAN or one given (and optionally saved)', async () => {
      await expect(
        createExpenseClaim(annaCtx, anna, {
          description: 'Lemonade',
          lines: [await line(annaCtx, 500)],
          saveIbanToProfile: false,
        }),
      ).rejects.toMatchObject({ code: 'validation_failed', details: [{ path: 'iban' }] });

      const first = await createExpenseClaim(annaCtx, anna, {
        description: 'Lemonade',
        lines: [await line(annaCtx, 500), await line(annaCtx, 725, 1)],
        iban: 'nl91 abna 0417 1643 00',
        accountHolder: 'A. Tester',
        saveIbanToProfile: true,
      });
      expect(first.status).toBe('SUBMITTED');
      expect(first.number).toBe(`D${year}-0001`);
      expect(first.totalCents).toBe(1225);
      expect(first.lines.map((l) => l.amountCents)).toEqual([500, 725]);
      expect(first.lines[0]!.receipt.url).toContain('receipt/');
      expect(first.payoutIban).toBe(IBAN);
      expect(first.payoutAccountHolder).toBe('A. Tester');

      const profile = await forTenant(t.tenant.id).member.findUniqueOrThrow({
        where: { id: anna },
        select: { ibanHash: true, accountHolder: true },
      });
      expect(profile.ibanHash).toBeTruthy();
      expect(profile.accountHolder).toBe('A. Tester');

      // Second claim: defaults to the profile account; numbering continues.
      const second = await createExpenseClaim(annaCtx, anna, {
        description: 'Tape',
        lines: [await line(annaCtx, 300)],
        saveIbanToProfile: false,
      });
      expect(second.number).toBe(`D${year}-0002`);
      expect(second.payoutIban).toBe(IBAN);
      expect(second.payoutAccountHolder).toBe('A. Tester');
    });

    it('never shows a full IBAN in lists', async () => {
      const own = await listOwnExpenseClaims(annaCtx, anna, { limit: 25 });
      expect(own.items.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(own)).not.toContain(IBAN);
      expect(own.items[0]!.payoutIbanMasked).toMatch(/^NL91 •••• •••• 00$/);
      const all = await listExpenseClaims(tessCtx, { limit: 25 });
      expect(JSON.stringify(all)).not.toContain(IBAN);
      await expect(listExpenseClaims(annaCtx, { limit: 25 })).rejects.toMatchObject({
        status: 403,
      });
      await expect(listOwnExpenseClaims(bramCtx, anna, { limit: 25 })).rejects.toMatchObject({
        status: 403,
      });
    });

    it('lets only the owner edit while waiting, and recomputes the total', async () => {
      const claim = await submit(annaCtx, anna);
      const edited = await updateExpenseClaim(annaCtx, claim.id, {
        description: 'Club drinks and snacks',
        lines: [await line(annaCtx, 1000), await line(annaCtx, 199, 2)],
        saveIbanToProfile: false,
      });
      expect(edited.totalCents).toBe(1199);
      expect(edited.description).toBe('Club drinks and snacks');
      expect(edited.number).toBe(claim.number);
      expect(
        await forTenant(t.tenant.id).expenseClaimLine.count({ where: { claimId: claim.id } }),
      ).toBe(2);

      await expect(
        updateExpenseClaim(bramCtx, claim.id, { description: 'mine', saveIbanToProfile: false }),
      ).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        updateExpenseClaim(tessCtx, claim.id, { description: 'board', saveIbanToProfile: false }),
      ).rejects.toMatchObject({
        status: 403,
      });
      // Other members cannot read it; managers can.
      await expect(getExpenseClaim(bramCtx, claim.id)).rejects.toMatchObject({ status: 403 });
      expect((await getExpenseClaim(tessCtx, claim.id)).id).toBe(claim.id);
    });

    it('returns with a reason, then the member edits and resubmits', async () => {
      const claim = await submit(annaCtx, anna);
      const returned = await returnExpenseClaim(tessCtx, claim.id, {
        reason: 'Receipt is unreadable',
      });
      expect(returned).toMatchObject({
        status: 'RETURNED',
        decisionReason: 'Receipt is unreadable',
        decidedById: tess,
      });
      expect(await emails(anna, 'expense.returned')).toBeGreaterThanOrEqual(1);

      await expect(approveExpenseClaim(tomCtx, claim.id)).rejects.toMatchObject({
        code: 'expense.invalid_status',
      });
      const fixed = await updateExpenseClaim(annaCtx, claim.id, {
        lines: [await line(annaCtx, 1250)],
        saveIbanToProfile: false,
      });
      expect(fixed.status).toBe('RETURNED');
      const again = await resubmitExpenseClaim(annaCtx, claim.id);
      expect(again).toMatchObject({ status: 'SUBMITTED', decisionReason: null, decidedAt: null });
      await expect(resubmitExpenseClaim(annaCtx, claim.id)).rejects.toMatchObject({ status: 409 });
    });

    it('refuses self-approval, approves, freezes and marks paid by hand', async () => {
      const own = await submit(tessCtx, tess);
      await expect(approveExpenseClaim(tessCtx, own.id)).rejects.toMatchObject({
        code: 'expense.own_claim',
      });
      await expect(rejectExpenseClaim(tessCtx, own.id, { reason: 'no' })).rejects.toMatchObject({
        code: 'expense.own_claim',
      });
      await expect(approveExpenseClaim(annaCtx, own.id)).rejects.toMatchObject({ status: 403 });

      // A stale review (the claim changed since) is refused.
      await expect(
        approveExpenseClaim(tomCtx, own.id, { updatedAt: new Date(0) }),
      ).rejects.toMatchObject({
        code: 'expense.changed',
      });
      const approved = await approveExpenseClaim(tomCtx, own.id, {
        updatedAt: new Date(own.updatedAt),
      });
      expect(approved).toMatchObject({
        status: 'APPROVED',
        decidedById: tom,
        decidedByName: expect.stringContaining('tom'),
      });
      expect(await emails(tess, 'expense.approved')).toBe(1);

      await expect(
        updateExpenseClaim(tessCtx, own.id, { description: 'later', saveIbanToProfile: false }),
      ).rejects.toMatchObject({
        code: 'expense.invalid_status',
      });
      await expect(withdrawExpenseClaim(tessCtx, own.id)).rejects.toMatchObject({
        code: 'expense.invalid_status',
      });
      await expect(approveExpenseClaim(tomCtx, own.id)).rejects.toMatchObject({
        code: 'expense.invalid_status',
      });

      const tomorrow = new Date(Date.now() + 2 * 86_400_000);
      await expect(
        markExpenseClaimPaid(tomCtx, own.id, { paidOn: tomorrow }),
      ).rejects.toMatchObject({
        code: 'validation_failed',
      });
      const paid = await markExpenseClaimPaid(tessCtx, own.id, { paidOn: today() });
      expect(paid).toMatchObject({
        status: 'PAID',
        paidVia: 'MANUAL',
        paidAt: today().toISOString(),
      });
      expect(await emails(tess, 'expense.paid')).toBe(1);
      await expect(
        markExpenseClaimPaid(tessCtx, own.id, { paidOn: today() }),
      ).rejects.toMatchObject({ status: 409 });

      const actions = await forTenant(t.tenant.id).auditLog.findMany({
        where: { entityId: own.id },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      });
      expect(actions.map((a) => a.action)).toEqual([
        'expense_claim.submitted',
        'expense_claim.approved',
        'expense_claim.paid',
      ]);
    });

    it('rejects for good, and lets only the owner withdraw', async () => {
      const rejected = await submit(bramCtx, bram);
      await rejectExpenseClaim(tessCtx, rejected.id, { reason: 'Not a club expense' });
      expect(await emails(bram, 'expense.rejected')).toBe(1);
      await expect(resubmitExpenseClaim(bramCtx, rejected.id)).rejects.toMatchObject({
        status: 409,
      });
      await expect(withdrawExpenseClaim(bramCtx, rejected.id)).rejects.toMatchObject({
        status: 409,
      });

      const waiting = await submit(bramCtx, bram);
      await expect(withdrawExpenseClaim(annaCtx, waiting.id)).rejects.toMatchObject({
        status: 403,
      });
      await expect(withdrawExpenseClaim(tessCtx, waiting.id)).rejects.toMatchObject({
        status: 403,
      });
      expect((await withdrawExpenseClaim(bramCtx, waiting.id)).status).toBe('WITHDRAWN');
      await expect(approveExpenseClaim(tessCtx, waiting.id)).rejects.toMatchObject({ status: 409 });
    });

    it('keeps the full history: both decisions with their reasons and who made them', async () => {
      const tessNamed: ServiceContext = {
        ...tessCtx,
        actor: { ...tessCtx.actor, label: 'Tess Treasurer' } as ServiceContext['actor'],
      };
      const annaNamed: ServiceContext = {
        ...annaCtx,
        actor: { ...annaCtx.actor, label: 'Anna' } as ServiceContext['actor'],
      };
      const claim = await submit(annaNamed, anna);
      await returnExpenseClaim(tessNamed, claim.id, { reason: 'Receipt is unreadable' });
      await updateExpenseClaim(annaNamed, claim.id, {
        description: 'Club drinks (new photo)',
        saveIbanToProfile: false,
      });
      await resubmitExpenseClaim(annaNamed, claim.id);
      await returnExpenseClaim(tessNamed, claim.id, { reason: 'Still blurry' });
      await resubmitExpenseClaim(annaNamed, claim.id);
      const approved = await approveExpenseClaim(tessNamed, claim.id);
      // The claim itself only carries the latest decision ...
      expect(approved.decisionReason).toBeNull();
      // ... the history keeps every step, oldest first.
      expect(approved.history.map((h) => [h.event, h.actor, h.reason])).toEqual([
        ['submitted', 'claimant', null],
        ['returned', 'manager', 'Receipt is unreadable'],
        ['updated', 'claimant', null],
        ['resubmitted', 'claimant', null],
        ['returned', 'manager', 'Still blurry'],
        ['resubmitted', 'claimant', null],
        ['approved', 'manager', null],
      ]);
      expect(approved.history.every((h) => !Number.isNaN(Date.parse(h.at)))).toBe(true);
      expect(approved.history[1]!.actorName).toBe('Tess Treasurer');
      expect(approved.payout).toBeNull();

      // The member sees the same steps, but not the manager's name.
      const own = await getExpenseClaim(annaNamed, claim.id);
      expect(own.history).toHaveLength(7);
      expect(own.history[0]!.actorName).toBe('Anna');
      expect(own.history[1]).toMatchObject({
        event: 'returned',
        actorName: null,
        reason: 'Receipt is unreadable',
      });

      const paid = await markExpenseClaimPaid(tessNamed, claim.id, { paidOn: today() });
      expect(paid.history.at(-1)).toMatchObject({
        event: 'paid',
        paidVia: 'MANUAL',
        paidOn: today().toISOString().slice(0, 10),
      });

      // History never leaks across claims.
      const otherClaim = await submit(bramCtx, bram);
      expect((await getExpenseClaim(tessCtx, otherClaim.id)).history).toHaveLength(1);
    });

    it('dates a withdrawal and a rejection in the history', async () => {
      const waiting = await submit(bramCtx, bram);
      const withdrawn = await withdrawExpenseClaim(bramCtx, waiting.id);
      expect(withdrawn.history.map((h) => h.event)).toEqual(['submitted', 'withdrawn']);
      expect(Date.parse(withdrawn.history[1]!.at)).toBeGreaterThanOrEqual(
        Date.parse(withdrawn.history[0]!.at),
      );

      const refused = await submit(bramCtx, bram);
      const rejected = await rejectExpenseClaim(tessCtx, refused.id, { reason: 'Private costs' });
      expect(rejected.history.at(-1)).toMatchObject({
        event: 'rejected',
        actor: 'manager',
        reason: 'Private costs',
      });
    });

    it('filters the manager list', async () => {
      const byStatus = await listExpenseClaims(tessCtx, { limit: 100, status: 'WITHDRAWN' });
      expect(byStatus.items.every((c) => c.status === 'WITHDRAWN')).toBe(true);
      expect(byStatus.items.length).toBeGreaterThanOrEqual(1);
      const byMember = await listExpenseClaims(tessCtx, { limit: 100, memberId: bram });
      expect(byMember.items.every((c) => c.memberId === bram)).toBe(true);
      const byCategory = await listExpenseClaims(tessCtx, {
        limit: 100,
        categoryId: categories[2]!.id,
      });
      expect(byCategory.items.length).toBeGreaterThanOrEqual(1);
      const future = await listExpenseClaims(tessCtx, {
        limit: 100,
        from: new Date(Date.now() + 3 * 86_400_000),
      });
      expect(future.items).toHaveLength(0);
      const upToToday = await listExpenseClaims(tessCtx, { limit: 100, to: today() });
      expect(upToToday.items.length).toBeGreaterThanOrEqual(5);
      const page = await listExpenseClaims(tessCtx, { limit: 2 });
      expect(page.nextCursor).toBeTruthy();
      const next = await listExpenseClaims(tessCtx, { limit: 2, cursor: page.nextCursor! });
      expect(next.items[0]!.id).not.toBe(page.items[0]!.id);
    });

    it('numbers claims gaplessly per year', async () => {
      const numbers = (
        await forTenant(t.tenant.id).expenseClaim.findMany({
          select: { sequence: true },
          orderBy: { sequence: 'asc' },
        })
      ).map((c) => c.sequence);
      expect(numbers).toEqual(numbers.map((_, i) => i + 1));
      const counter = await forTenant(t.tenant.id).billingCounter.findFirstOrThrow({
        where: { key: `expense:${year}` },
      });
      expect(counter.value).toBe(numbers.length);
    });
  });

  describe('links', () => {
    it('only allows a committee the member belongs to (managers may pick any) and any activity', async () => {
      const db = systemClient();
      const committee = await db.committee.create({
        data: { tenantId: t.tenant.id, name: 'Barcie', slug: `barcie-${stamp}` },
      });
      await db.committeeMembership.create({
        data: { tenantId: t.tenant.id, committeeId: committee.id, memberId: anna },
      });
      const activity = await db.activity.create({
        data: {
          tenantId: t.tenant.id,
          title: 'Borrel',
          slug: `borrel-${stamp}`,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 3_600_000),
          timezone: 'Europe/Amsterdam',
        },
      });

      const ok = await submit(annaCtx, anna, {
        committeeId: committee.id,
        activityId: activity.id,
      });
      expect(ok).toMatchObject({ committeeName: 'Barcie', activityTitle: 'Borrel' });
      await expect(submit(bramCtx, bram, { committeeId: committee.id })).rejects.toMatchObject({
        details: [{ path: 'committeeId' }],
      });
      expect((await submit(tessCtx, tess, { committeeId: committee.id })).committeeId).toBe(
        committee.id,
      );
      await expect(
        submit(bramCtx, bram, { activityId: '00000000-0000-7000-8000-000000000000' }),
      ).rejects.toMatchObject({
        details: [{ path: 'activityId' }],
      });

      const filtered = await listExpenseClaims(tessCtx, { limit: 100, committeeId: committee.id });
      expect(filtered.items).toHaveLength(2);

      // Having left the committee, the member can still edit other fields of the claim.
      await db.committeeMembership.updateMany({
        where: { memberId: anna },
        data: { endedAt: new Date() },
      });
      const edited = await updateExpenseClaim(annaCtx, ok.id, {
        description: 'Borrel supplies',
        committeeId: committee.id,
        saveIbanToProfile: false,
      });
      expect(edited.committeeId).toBe(committee.id);
    });
  });

  describe('receipts', () => {
    it('can only be uploaded privately as PDF or image, with an expenses permission', async () => {
      const upload = (ctx: ServiceContext, isPublic: boolean, contentType: string) =>
        uploadFile(ctx, {
          purpose: 'RECEIPT',
          isPublic,
          filename: 'r',
          contentType,
          body: Buffer.from('x'),
        });
      await expect(upload(as(t, anna, []), false, 'application/pdf')).rejects.toMatchObject({
        status: 403,
      });
      await expect(upload(annaCtx, true, 'image/png')).rejects.toMatchObject({
        code: 'validation_failed',
      });
      await expect(upload(annaCtx, false, 'text/html')).rejects.toMatchObject({
        code: 'validation_failed',
      });
      expect((await upload(annaCtx, false, 'image/jpeg')).id).toBeTruthy();
    });

    it('must belong to the claimant or come from a manager', async () => {
      const annasReceipt = await receipt(annaCtx);
      const base = { description: 'x', iban: IBAN, saveIbanToProfile: false };
      await expect(
        createExpenseClaim(bramCtx, bram, {
          ...base,
          lines: [{ ...(await line(bramCtx, 100)), receiptFileId: annasReceipt }],
        }),
      ).rejects.toMatchObject({ details: [{ path: 'lines.0.receiptFileId' }] });

      // A file of another purpose is not a receipt.
      const photo = await uploadFile(bramCtx, {
        purpose: 'MEMBER_PHOTO',
        isPublic: false,
        filename: 'me.png',
        contentType: 'image/png',
        body: Buffer.from('x'),
      });
      await expect(
        createExpenseClaim(bramCtx, bram, {
          ...base,
          lines: [{ ...(await line(bramCtx, 100)), receiptFileId: photo.id }],
        }),
      ).rejects.toMatchObject({ details: [{ path: 'lines.0.receiptFileId' }] });

      // A receipt the treasurer scanned for Bram is fine.
      const scanned = await receipt(tessCtx);
      const claim = await createExpenseClaim(bramCtx, bram, {
        ...base,
        lines: [{ ...(await line(bramCtx, 100)), receiptFileId: scanned }],
      });
      expect(claim.lines[0]!.receipt.id).toBe(scanned);
      // ...but once on Bram's claim, nobody else can attach it.
      await expect(
        createExpenseClaim(annaCtx, anna, {
          ...base,
          lines: [{ ...(await line(annaCtx, 100)), receiptFileId: scanned }],
        }),
      ).rejects.toMatchObject({ details: [{ path: 'lines.0.receiptFileId' }] });

      // Download: uploader, claimant, manager; not other members, not settings managers.
      expect((await getFile(tessCtx, scanned)).id).toBe(scanned);
      expect((await getFile(bramCtx, scanned)).id).toBe(scanned);
      expect((await getFile(tomCtx, scanned)).id).toBe(scanned);
      await expect(getFile(annaCtx, scanned)).rejects.toMatchObject({ status: 403 });
      await expect(
        getFile(as(t, anna, [PERMISSIONS.SETTINGS_MANAGE]), scanned),
      ).rejects.toMatchObject({ status: 403 });
      expect((await getFile(annaCtx, annasReceipt)).id).toBe(annasReceipt);
      await expect(getFile(bramCtx, annasReceipt)).rejects.toMatchObject({ status: 403 });

      // Attached receipts are part of the record; loose ones can be deleted by the uploader.
      await expect(deleteFile(tessCtx, scanned)).rejects.toMatchObject({ code: 'file.in_use' });
      await deleteFile(annaCtx, annasReceipt);
    });
  });

  describe('attention and export', () => {
    it('counts waiting claims for managers only, when the module is on', async () => {
      await systemClient().tenant.update({
        where: { id: t.tenant.id },
        data: { modules: { ...ALL_MODULES_ON, expenses: false } },
      });
      expect(await getAttentionCounts(tessCtx)).not.toHaveProperty('pendingExpenseClaims');
      await systemClient().tenant.update({
        where: { id: t.tenant.id },
        data: { modules: { ...ALL_MODULES_ON, expenses: true } },
      });
      const waiting = await forTenant(t.tenant.id).expenseClaim.count({
        where: { status: 'SUBMITTED' },
      });
      expect((await getAttentionCounts(tessCtx)).pendingExpenseClaims).toBe(waiting);
      expect(await getAttentionCounts(annaCtx)).not.toHaveProperty('pendingExpenseClaims');
    });

    it('includes claims, lines and categories in the full export without IBANs', async () => {
      const { zip, entities } = await buildFullExportArchive(t.tenant.id, 'csv');
      expect(entities.expense_claims).toBeGreaterThan(0);
      expect(entities.expense_claim_lines).toBeGreaterThan(0);
      expect(entities.expense_categories).toBeGreaterThan(0);
      const csv = await (await JSZip.loadAsync(zip)).file('expense_claims.csv')!.async('string');
      expect(csv.split('\n')[0]).toContain('payoutAccountHolder');
      expect(csv).not.toMatch(/payoutIban|NL91ABNA/);
    });
  });

  describe('tenant isolation', () => {
    it('cannot see or reuse another association’s claims and receipts', async () => {
      const claim = await submit(annaCtx, anna);
      const outsider = await other.createMember(`out-${stamp}@exp.test`);
      const outsiderCtx = as(other, outsider, MANAGE);
      await expect(getExpenseClaim(outsiderCtx, claim.id)).rejects.toMatchObject({ status: 404 });
      await expect(approveExpenseClaim(outsiderCtx, claim.id)).rejects.toMatchObject({
        status: 404,
      });
      expect((await listExpenseClaims(outsiderCtx, { limit: 100 })).items).toHaveLength(0);
      await expect(getFile(outsiderCtx, claim.lines[0]!.receipt.id)).rejects.toMatchObject({
        status: 404,
      });

      const theirCategories = await listExpenseCategories(outsiderCtx);
      await expect(
        createExpenseClaim(outsiderCtx, outsider, {
          description: 'x',
          iban: OTHER_IBAN,
          saveIbanToProfile: false,
          lines: [
            {
              spentOn: today(),
              description: 'x',
              categoryId: theirCategories[0]!.id,
              amountCents: 100,
              receiptFileId: claim.lines[0]!.receipt.id,
            },
          ],
        }),
      ).rejects.toMatchObject({ details: [{ path: 'lines.0.receiptFileId' }] });
      await expect(
        createExpenseClaim(outsiderCtx, outsider, {
          description: 'x',
          iban: OTHER_IBAN,
          saveIbanToProfile: false,
          lines: [{ ...(await line(outsiderCtx, 100)) }],
        }),
      ).rejects.toMatchObject({ details: [{ path: 'lines.0.categoryId' }] });
    });
  });
});
