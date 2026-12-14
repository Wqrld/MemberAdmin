import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelActivity } from '../src/services/activity-service';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import { creditInvoice, voidInvoice } from '../src/services/invoice-service';
import { exportJournalCsv } from '../src/services/journal-export';
import { cancelSignup, createSignup } from '../src/services/signup-service';
import {
  computeTabPlan,
  getActivityTab,
  getMemberTab,
  getTabOverview,
  runTabRun,
  startDueTabRuns,
  writeOffTab,
} from '../src/services/tab-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const DAY = 86_400_000;

describe.skipIf(!available)('activity tab (paid afterwards)', () => {
  let t: TestTenant;
  const stamp = Date.now();
  const db = () => systemClient();
  const mk = (n: string) => t.createMember(`${n}-${stamp}@tab.test`);

  async function activity(
    title: string,
    priceCents: number | null,
    startsInDays = 7,
  ): Promise<string> {
    const start = new Date(Date.now() + startsInDays * DAY);
    return (
      await db().activity.create({
        data: {
          tenantId: t.tenant.id,
          title,
          slug: `${title.toLowerCase().replace(/\W+/g, '-')}-${Math.random().toString(36).slice(2, 6)}`,
          status: 'PUBLISHED',
          startsAt: start,
          endsAt: new Date(start.getTime() + 7_200_000),
          timezone: 'Europe/Amsterdam',
          requiresPayment: priceCents !== null,
          priceCents,
        },
        select: { id: true },
      })
    ).id;
  }
  /** The activity has taken place: tab items for it become billable. */
  const happened = (activityId: string) =>
    db().activity.update({
      where: { id: activityId },
      data: {
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() - DAY + 3_600_000),
      },
    });

  const setTab = (extra: Record<string, unknown> = {}) =>
    updateBillingSettings(t.boardCtx, {
      tabMode: 'MONTHLY',
      tabBillingDay: 1,
      tabMinimumCents: 0,
      ...extra,
    } as never);

  async function runTab(params: Record<string, unknown> = {}) {
    const run = await db().billingRun.create({
      data: {
        tenantId: t.tenant.id,
        periodKey: `tab-test-${Math.random().toString(36).slice(2, 8)}`,
        params: { kind: 'TAB', includeBelowMinimum: false, sendEmails: false, ...params },
        currency: 'EUR',
      },
      select: { id: true },
    });
    await runTabRun(t.tenant.id, run.id);
    return forTenant(t.tenant.id).billingRun.findUniqueOrThrow({ where: { id: run.id } });
  }
  const chargesOf = (memberId: string) =>
    forTenant(t.tenant.id).charge.findMany({ where: { memberId }, orderBy: { createdAt: 'asc' } });
  const invoicesOf = (memberId: string) =>
    forTenant(t.tenant.id).invoice.findMany({
      where: { memberId },
      include: { lines: true, charges: true },
    });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('tab');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('keeps the old behaviour while the tab is off: a loose charge to pay now', async () => {
    const member = await mk('off');
    const a = await activity('Borrel', 500);
    const result = await createSignup(t.memberCtx(member), a, { guestCount: 0 });
    expect(result.onTab).toBe(false);
    const [charge] = await chargesOf(member);
    expect(charge).toMatchObject({ status: 'OPEN', amountCents: 500, source: 'ACTIVITY' });
    expect(charge!.dueAt).not.toBeNull();
  });

  describe('with a monthly tab', () => {
    beforeAll(async () => {
      await setTab();
    });

    it('puts paid signups (guests included) on the tab, not in debtors', async () => {
      const member = await mk('onTab');
      const a = await activity('Skiweekend', 2_500);
      const result = await createSignup(t.memberCtx(member), a, { guestCount: 2 });
      expect(result.onTab).toBe(true);
      const [charge] = await chargesOf(member);
      expect(charge).toMatchObject({ status: 'ON_TAB', amountCents: 7_500, dueAt: null });

      const tab = await getMemberTab(t.memberCtx(member), member);
      expect(tab).toMatchObject({
        mode: 'MONTHLY',
        totalCents: 7_500,
        billableCents: 0,
        collectionMethod: 'PAYMENT_LINK',
      });
      expect(tab.items[0]).toMatchObject({
        activityTitle: 'Skiweekend',
        guestCount: 2,
        billable: false,
      });
      expect(tab.nextBillingDate).toMatch(/^\d{4}-\d{2}-\d{2}$/); // today: this month's billing day has passed and its run is still due
      // Not a debt: nothing to bill before the activity has taken place.
      const plan = await computeTabPlan(t.tenant, { includeBelowMinimum: false });
      expect(plan.members.find((m) => m.memberId === member)).toBeUndefined();
    });

    it('does not let other members read someone else’s tab', async () => {
      const a = await mk('spy');
      const b = await mk('victim');
      await expect(getMemberTab(t.memberCtx(a), b)).rejects.toThrow(/permission/i);
    });

    it('rolls a member’s billable items into ONE invoice with a line per activity, once', async () => {
      const member = await mk('rollup');
      const first = await activity('Pubquiz', 500);
      const second = await activity('Diner', 1_500);
      const future = await activity('Gala', 4_000);
      await createSignup(t.memberCtx(member), first, { guestCount: 0 });
      await createSignup(t.memberCtx(member), second, { guestCount: 1 });
      await createSignup(t.memberCtx(member), future, { guestCount: 0 });
      await happened(first);
      await happened(second);

      const run = await runTab({ memberIds: [member] });
      expect(run).toMatchObject({ status: 'COMPLETED', invoicedCount: 1, totalCents: 3_500 });

      const [invoice, ...rest] = await invoicesOf(member);
      expect(rest).toHaveLength(0);
      expect(invoice).toMatchObject({ totalCents: 3_500, status: 'OPEN' });
      expect(invoice!.lines.map((l) => l.amountCents).sort((x, y) => x - y)).toEqual([500, 3_000]);
      expect(invoice!.lines.map((l) => l.description).join('|')).toMatch(
        /Pubquiz.*\|?.*Diner.*jij \+ 1 gast|Diner.*jij \+ 1 gast.*\|?.*Pubquiz/s,
      );
      expect(invoice!.charges).toHaveLength(1);
      expect(invoice!.charges[0]).toMatchObject({
        source: 'TAB',
        status: 'OPEN',
        amountCents: 3_500,
      });

      const charges = await chargesOf(member);
      const byStatus = (s: string) => charges.filter((c) => c.status === s);
      expect(byStatus('INVOICED')).toHaveLength(2);
      expect(byStatus('INVOICED').every((c) => c.rolledUpIntoId === invoice!.charges[0]!.id)).toBe(
        true,
      );
      expect(byStatus('ON_TAB')).toHaveLength(1); // the gala is still to come

      // Idempotent: a second run bills nobody twice.
      const again = await runTab({ memberIds: [member] });
      expect(again).toMatchObject({ status: 'COMPLETED', invoicedCount: 0 });
      expect(await invoicesOf(member)).toHaveLength(1);
    });

    it('bills different members separately and only those named', async () => {
      const x = await mk('multi-x');
      const y = await mk('multi-y');
      const a = await activity('Kampvuur', 1_000);
      await createSignup(t.memberCtx(x), a, { guestCount: 0 });
      await createSignup(t.memberCtx(y), a, { guestCount: 0 });
      await happened(a);
      await runTab({ memberIds: [x] });
      expect(await invoicesOf(x)).toHaveLength(1);
      expect(await invoicesOf(y)).toHaveLength(0);
    });

    it('rolls an amount below the minimum over, unless the member has left', async () => {
      await setTab({ tabMinimumCents: 1_000 });
      const stays = await mk('min-stays');
      const leaves = await mk('min-leaves');
      const a = await activity('Koffie', 300);
      await createSignup(t.memberCtx(stays), a, { guestCount: 0 });
      await createSignup(t.memberCtx(leaves), a, { guestCount: 0 });
      await happened(a);
      await db().member.update({ where: { id: leaves }, data: { status: 'ALUMNUS' } });

      const plan = await computeTabPlan(t.tenant, { includeBelowMinimum: false });
      expect(plan.skipped.find((s) => s.memberId === stays)).toMatchObject({
        reason: 'below_minimum',
        totalCents: 300,
      });
      expect(plan.members.map((m) => m.memberId)).toContain(leaves);

      const tab = await getMemberTab(t.memberCtx(stays), stays);
      expect(tab).toMatchObject({ billableCents: 300, belowMinimum: true });

      // The board can bill it anyway.
      const forced = await computeTabPlan(t.tenant, {
        memberIds: [stays],
        includeBelowMinimum: true,
      });
      expect(forced.members.map((m) => m.memberId)).toEqual([stays]);
      await setTab({ tabMinimumCents: 0 });
    });

    it('removes the item when a signup is cancelled before billing', async () => {
      const member = await mk('cancel-early');
      const a = await activity('Workshop', 2_000);
      const { signupId } = await createSignup(t.memberCtx(member), a, { guestCount: 0 });
      await cancelSignup(t.memberCtx(member), a, member);
      const [charge] = await chargesOf(member);
      expect(['VOID']).toContain(charge!.status);
      expect(signupId).toBeTruthy();
      expect((await getMemberTab(t.memberCtx(member), member)).totalCents).toBe(0);
    });

    it('credits a signup that is cancelled after it was invoiced, on the next run', async () => {
      const member = await mk('cancel-late');
      const a = await activity('Concert', 3_000);
      const b = await activity('Film', 1_000);
      await createSignup(t.memberCtx(member), a, { guestCount: 0 });
      await createSignup(t.memberCtx(member), b, { guestCount: 0 });
      await happened(a);
      await happened(b);
      await runTab({ memberIds: [member] });
      expect((await invoicesOf(member))[0]).toMatchObject({ totalCents: 4_000 });

      // An organiser cancels the concert afterwards.
      await cancelActivity(t.boardCtx, a, { notifyParticipants: false });
      let tab = await getMemberTab(t.memberCtx(member), member);
      expect(tab.items).toHaveLength(1);
      expect(tab.items[0]).toMatchObject({ kind: 'CREDIT', amountCents: -3_000 });

      // Cancelling again must not credit twice.
      await cancelActivity(t.boardCtx, a, { notifyParticipants: false });
      tab = await getMemberTab(t.memberCtx(member), member);
      expect(tab.totalCents).toBe(-3_000);

      // A credit alone is not billed: it waits for the next real cost.
      const alone = await computeTabPlan(t.tenant, {
        memberIds: [member],
        includeBelowMinimum: false,
      });
      expect(alone.skipped[0]).toMatchObject({ reason: 'credit_balance', totalCents: -3_000 });

      const c = await activity('Bowlen', 5_000);
      await createSignup(t.memberCtx(member), c, { guestCount: 0 });
      await happened(c);
      await runTab({ memberIds: [member] });
      const invoices = await invoicesOf(member);
      expect(invoices).toHaveLength(2);
      const second = invoices.find((i) => i.totalCents === 2_000)!;
      expect(second.lines.map((l) => l.amountCents).sort((x, y) => x - y)).toEqual([-3_000, 5_000]);
    });

    it('releases the items when an invoice is voided and cancels them when it is credited', async () => {
      const voided = await mk('void');
      const credited = await mk('credit');
      const a = await activity('Sportdag', 1_200);
      await createSignup(t.memberCtx(voided), a, { guestCount: 0 });
      await createSignup(t.memberCtx(credited), a, { guestCount: 0 });
      await happened(a);
      await runTab({ memberIds: [voided, credited] });

      const [v] = await invoicesOf(voided);
      await voidInvoice(t.boardCtx, v!.id, 'oops');
      expect((await chargesOf(voided)).map((c) => c.status).sort()).toEqual(['ON_TAB', 'VOID']);
      // ...and is billed again on the next run.
      await runTab({ memberIds: [voided] });
      const reissued = await invoicesOf(voided);
      expect(reissued.filter((i) => i.status === 'OPEN')).toHaveLength(1);

      const [c] = await invoicesOf(credited);
      await creditInvoice(t.boardCtx, c!.id, { reason: 'refund' });
      expect((await chargesOf(credited)).map((x) => x.status).sort()).toEqual(['VOID', 'VOID']);
      expect((await getMemberTab(t.memberCtx(credited), credited)).totalCents).toBe(0);
    });

    it('voids the tab items when an activity is cancelled before billing', async () => {
      const member = await mk('act-cancel');
      const a = await activity('Uitje', 800);
      await createSignup(t.memberCtx(member), a, { guestCount: 0 });
      await cancelActivity(t.boardCtx, a, { notifyParticipants: false });
      expect((await chargesOf(member))[0]!.status).toBe('VOID');
    });

    it('skips trashed and anonymised members and lets the treasurer write their tab off', async () => {
      const gone = await mk('trashed');
      const anon = await mk('anon');
      const a = await activity('Open dag', 900);
      await createSignup(t.memberCtx(gone), a, { guestCount: 0 });
      await createSignup(t.memberCtx(anon), a, { guestCount: 0 });
      await happened(a);
      await db().member.update({ where: { id: gone }, data: { deletedAt: new Date() } });
      await db().member.update({ where: { id: anon }, data: { anonymizedAt: new Date() } });

      const plan = await computeTabPlan(t.tenant, { includeBelowMinimum: true });
      expect(plan.skipped.find((s) => s.memberId === gone)?.reason).toBe('member_trashed');
      expect(plan.skipped.find((s) => s.memberId === anon)?.reason).toBe('member_anonymised');
      expect(plan.members.map((m) => m.memberId)).not.toContain(anon);

      expect(await writeOffTab(t.boardCtx, anon, 'anonymised')).toEqual({ writtenOff: 1 });
      expect((await chargesOf(anon))[0]!.status).toBe('WRITTEN_OFF');
      await expect(writeOffTab(t.memberCtx(gone), gone)).rejects.toThrow(/permission/i);
    });

    it('chooses direct debit for members with a mandate and a pay link otherwise', async () => {
      await updateBillingSettings(t.boardCtx, {
        creditorId: 'NL69ZZZ123456780000',
        creditorName: 'Test Vereniging',
        creditorIban: 'NL91ABNA0417164300',
        creditorBic: 'ABNANL2A',
      } as never);
      const withMandate = await mk('dd');
      const without = await mk('link');
      const a = await activity('Kerstborrel', 700);
      await createSignup(t.memberCtx(withMandate), a, { guestCount: 0 });
      await createSignup(t.memberCtx(without), a, { guestCount: 0 });
      await happened(a);
      const { encryptIban } = await import('../src/finance/iban-store');
      const enc = encryptIban('NL02ABNA0123456789');
      await db().sepaMandate.create({
        data: {
          tenantId: t.tenant.id,
          memberId: withMandate,
          reference: `M-${stamp}`,
          ibanEncrypted: enc.encrypted,
          ibanHash: enc.hash,
          accountHolder: 'Tester',
          signedAt: new Date(),
          signedVia: 'PAPER',
        } as never,
      });
      const plan = (
        await computeTabPlan(t.tenant, {
          memberIds: [withMandate, without],
          includeBelowMinimum: false,
        })
      ).plan;
      const method = (id: string) => plan.items.find((i) => i.memberId === id)?.collectionMethod;
      expect(method(withMandate)).toBe('DIRECT_DEBIT');
      expect(method(without)).toBe('PAYMENT_LINK');
    });

    it('shows the board the tab per member and per activity', async () => {
      const member = await mk('overview');
      const a = await activity('Barbecue', 1_100);
      await createSignup(t.memberCtx(member), a, { guestCount: 1 });
      const overview = await getTabOverview(t.boardCtx);
      expect(overview.members.find((m) => m.memberId === member)).toMatchObject({
        totalCents: 2_200,
        itemCount: 1,
      });
      expect(overview.activities.find((x) => x.activityId === a)).toMatchObject({
        itemCount: 1,
        totalCents: 2_200,
      });
      const detail = await getActivityTab(t.boardCtx, a);
      expect(detail.debtors).toEqual([
        expect.objectContaining({ memberId: member, state: 'ON_TAB', guestCount: 1 }),
      ]);
      await expect(getTabOverview(t.memberCtx(member))).rejects.toThrow(/permission/i);
    });
  });

  it('promotes a waitlisted member onto the tab', async () => {
    await setTab();
    const first = await mk('wl-1');
    const second = await mk('wl-2');
    const a = await activity('Klein feest', 600);
    await db().activity.update({ where: { id: a }, data: { capacity: 1, waitlistEnabled: true } });
    await createSignup(t.memberCtx(first), a, { guestCount: 0 });
    const waiting = await createSignup(t.memberCtx(second), a, { guestCount: 0 });
    expect(waiting.status).toBe('WAITLISTED');
    expect(await chargesOf(second)).toHaveLength(0);
    await cancelSignup(t.memberCtx(first), a, first);
    const [charge] = await chargesOf(second);
    expect(charge).toMatchObject({ status: 'ON_TAB', amountCents: 600 });
  });

  it('starts the scheduled run once per period, on or after the billing day', async () => {
    await setTab({ tabBillingDay: 1 });
    const member = await mk('sched');
    const a = await activity('Maandborrel', 400);
    await createSignup(t.memberCtx(member), a, { guestCount: 0 });
    await happened(a);

    const started = await startDueTabRuns(new Date());
    expect(started).toBeGreaterThanOrEqual(1);
    const runs = await forTenant(t.tenant.id).billingRun.findMany({
      where: { periodKey: { startsWith: 'tab-2' } },
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.params).toMatchObject({ kind: 'TAB', scheduled: true });
    // The same day again: the period already has its run.
    await startDueTabRuns(new Date());
    expect(
      await forTenant(t.tenant.id).billingRun.count({
        where: { periodKey: { startsWith: 'tab-2' } },
      }),
    ).toBe(1);
    // The started run is also queued for a worker. Finish it here and wait for it, so a worker
    // still busy with it cannot race the tenant purge in afterAll.
    await runTabRun(t.tenant.id, runs[0]!.id);
    await expect
      .poll(
        async () =>
          (
            await forTenant(t.tenant.id).billingRun.findUniqueOrThrow({
              where: { id: runs[0]!.id },
            })
          ).status,
        {
          timeout: 10_000,
        },
      )
      .toBe('COMPLETED');
  });

  it('exports a bookkeeping journal of invoices and payments', async () => {
    const member = await mk('journal');
    const a = await activity('Boekhouddag', 1_000);
    await createSignup(t.memberCtx(member), a, { guestCount: 0 });
    await happened(a);
    await runTab({ memberIds: [member] });
    const day = new Date();
    const file = await exportJournalCsv(t.boardCtx, {
      from: new Date(day.getTime() - DAY),
      to: new Date(day.getTime() + DAY),
    });
    expect(
      file.body.startsWith(
        '﻿date;type;reference;invoice_number;member;description;amount;currency;method;status',
      ),
    ).toBe(true);
    expect(file.body).toMatch(
      /INVOICE;\d{4}-\d{4};\d{4}-\d{4};.*;Activiteiten t\/m .*;10,00;EUR;;OPEN/,
    );
    await expect(
      exportJournalCsv(t.boardCtx, { from: new Date('2020-01-01'), to: new Date('2022-01-01') }),
    ).rejects.toThrow(/year/i);
    await expect(exportJournalCsv(t.memberCtx(member), { from: day, to: day })).rejects.toThrow(
      /permission/i,
    );
  });
});
