import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvoice, markInvoicePaid, voidInvoice } from '../src/services/invoice-service';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import { processUnpaidDues } from '../src/services/membership-expiry-service';
import { updateMemberAsBoard } from '../src/services/member-service';
import { localDaysOverdue } from '../src/services/unpaid-dues';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const DAY = 86_400_000;
const WARNING = 'member.expiry-warning';

describe('local day arithmetic', () => {
  it('counts calendar days in the association timezone, not 24 h blocks', () => {
    // 23:30 on 1 Jan in Amsterdam is still 1 Jan in UTC only until 23:00; 22:30Z is already 23:30 local.
    const due = new Date('2026-01-01T22:30:00Z');
    const now = new Date('2026-01-31T23:30:00Z'); // 1 Feb 00:30 in Amsterdam, still 31 Jan in UTC
    expect(localDaysOverdue(due, now, 'Europe/Amsterdam')).toBe(31);
    expect(localDaysOverdue(due, now, 'UTC')).toBe(30);
    expect(localDaysOverdue(due, due, 'Europe/Amsterdam')).toBe(0);
  });
});

describe.skipIf(!available)('unpaid dues deactivate and reactivate members', () => {
  let t: TestTenant;
  let tierId: string;
  const stamp = Date.now();
  let n = 0;

  /** A member with a live membership and a dues invoice that is `daysOverdue` days late. */
  const owing = async (
    name: string,
    daysOverdue: number,
    opts: { tier?: boolean; membership?: boolean } = {},
  ) => {
    const memberId = await t.createMember(`${name}-${stamp}-${n++}@exp.test`);
    if (opts.membership !== false) {
      await systemClient().membership.create({
        data: {
          tenantId: t.tenant.id,
          memberId,
          tierId,
          status: 'ACTIVE',
          startsAt: new Date(Date.now() - 400 * DAY),
        },
      });
    }
    const invoice = await createInvoice(t.boardCtx, {
      memberId,
      lines: [{ description: 'Contributie', quantity: 1, unitCents: 5_000 }],
      sendEmail: false,
    } as never);
    const dueAt = new Date(Date.now() - daysOverdue * DAY);
    await systemClient().invoice.update({
      where: { id: invoice.id },
      data: { dueAt, ...(opts.tier === false ? {} : { tierId }) },
    });
    await systemClient().charge.update({ where: { id: invoice.chargeId! }, data: { dueAt } });
    return { memberId, invoiceId: invoice.id };
  };

  const member = (id: string) => systemClient().member.findUniqueOrThrow({ where: { id } });
  const memberships = (id: string) =>
    systemClient().membership.findMany({ where: { memberId: id } });
  const mails = (id: string, template: string) =>
    systemClient().emailMessage.findMany({ where: { memberId: id, template } });
  const history = (id: string) =>
    systemClient().memberStatusChange.findMany({
      where: { memberId: id },
      orderBy: { createdAt: 'asc' },
    });

  /** Pretends the date the warning promised has passed. */
  const warningDatePassed = async (id: string) => {
    for (const mail of await mails(id, WARNING)) {
      await systemClient().emailMessage.update({
        where: { id: mail.id },
        data: { payload: { ...(mail.payload as object), expiresOn: '2000-01-01' } },
      });
    }
  };

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('exp');
    const tier = await systemClient().membershipTier.create({
      data: { tenantId: t.tenant.id, name: 'Lid', priceCents: 5_000, currency: 'EUR' },
      select: { id: true },
    });
    tierId = tier.id;
    await updateBillingSettings(t.boardCtx, {
      expireUnpaidEnabled: true,
      expireUnpaidGraceDays: 30,
    });
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('does nothing while the setting is off', async () => {
    const late = await owing('off', 60);
    await updateBillingSettings(t.boardCtx, { expireUnpaidEnabled: false });
    expect(await processUnpaidDues(t.tenant)).toEqual({ warned: 0, expired: 0 });
    expect(await mails(late.memberId, WARNING)).toHaveLength(0);
    await updateBillingSettings(t.boardCtx, { expireUnpaidEnabled: true });
    // Leave the others a clean slate: this member is out of the picture.
    await systemClient().member.update({
      where: { id: late.memberId },
      data: { expiryExempt: true },
    });
  });

  it('warns first and never deactivates in the same run, however late the debt is', async () => {
    const fresh = await owing('fresh', 5);
    const late = await owing('late', 60);

    const result = await processUnpaidDues(t.tenant);
    expect(result).toEqual({ warned: 1, expired: 0 });

    const [warning] = await mails(late.memberId, WARNING);
    const payload = warning!.payload as { invoiceId: string; expiresOn: string };
    expect(payload.invoiceId).toBe(late.invoiceId);
    // At least a week from today even though the grace period ended long ago.
    expect(Date.parse(`${payload.expiresOn}T00:00:00Z`)).toBeGreaterThanOrEqual(
      Date.now() + 6 * DAY,
    );
    expect((await member(late.memberId)).status).toBe('ACTIVE');
    expect(await mails(fresh.memberId, WARNING)).toHaveLength(0);

    // Running again the same night changes nothing.
    expect(await processUnpaidDues(t.tenant)).toEqual({ warned: 0, expired: 0 });
    expect(await mails(late.memberId, WARNING)).toHaveLength(1);
  });

  it('deactivates once the promised date has passed, and records why', async () => {
    const late = await owing('expire', 45);
    await processUnpaidDues(t.tenant); // warns
    expect((await member(late.memberId)).status).toBe('ACTIVE');
    await warningDatePassed(late.memberId);

    const result = await processUnpaidDues(t.tenant);
    expect(result.expired).toBe(1);

    const after = await member(late.memberId);
    expect(after.status).toBe('INACTIVE');
    expect(after.unpaidExpiredAt).not.toBeNull();
    expect((await memberships(late.memberId)).map((m) => m.status)).toEqual(['EXPIRED']);
    expect((await history(late.memberId)).at(-1)).toMatchObject({
      fromStatus: 'ACTIVE',
      toStatus: 'INACTIVE',
      reason: 'Unpaid contribution',
    });
    const audit = await systemClient().auditLog.findFirst({
      where: {
        tenantId: t.tenant.id,
        action: 'membership.expired_unpaid',
        entityId: late.memberId,
      },
    });
    expect(audit).not.toBeNull();

    // Idempotent: nothing left to do.
    expect(await processUnpaidDues(t.tenant)).toEqual({ warned: 0, expired: 0 });
    expect(await history(late.memberId)).toHaveLength(1);
  });

  it('leaves alone members someone is already dealing with', async () => {
    const partial = await owing('partial', 45);
    const exempt = await owing('exempt', 45);
    const voided = await owing('void', 45);
    const noTier = await owing('notier', 45, { tier: false });
    const noMembership = await owing('nomembership', 45, { membership: false });
    const inFlight = await owing('flight', 45);
    const manual = await owing('manual', 45);

    await markInvoicePaid(t.boardCtx, partial.invoiceId, {
      amountCents: 1_000,
      method: 'BANK_TRANSFER',
    });
    await systemClient().member.update({
      where: { id: exempt.memberId },
      data: { expiryExempt: true },
    });
    await voidInvoice(t.boardCtx, voided.invoiceId, 'oops');
    await systemClient().member.update({
      where: { id: manual.memberId },
      data: { status: 'INACTIVE' },
    });
    const db = systemClient();
    const batch = await db.collectionBatch.create({
      data: {
        tenantId: t.tenant.id,
        messageId: `COL-EXP-${stamp}`,
        status: 'SUBMITTED',
        requestedCollectionDate: new Date(),
        totalCents: 5_000,
        itemCount: 1,
      } as never,
      select: { id: true },
    });
    const mandate = await db.sepaMandate.create({
      data: {
        tenantId: t.tenant.id,
        memberId: inFlight.memberId,
        reference: `M-EXP-${stamp}`,
        status: 'ACTIVE',
        sequence: 'RCUR',
        signedAt: new Date(),
        signedVia: 'PAPER',
        ibanEncrypted: Buffer.from('x'),
        ibanHash: `h-exp-${stamp}`,
        accountHolder: 'X',
      } as never,
      select: { id: true },
    });
    await db.collectionItem.create({
      data: {
        tenantId: t.tenant.id,
        batchId: batch.id,
        invoiceId: inFlight.invoiceId,
        mandateId: mandate.id,
        amountCents: 5_000,
        sequence: 'RCUR',
        endToEndId: `E2E-${stamp}`,
        remittance: `R-${stamp}`,
        status: 'PENDING',
      } as never,
    });

    await processUnpaidDues(t.tenant);
    for (const other of [partial, exempt, voided, noTier, noMembership, inFlight, manual]) {
      expect(await mails(other.memberId, WARNING)).toHaveLength(0);
    }
  });

  it('never treats an activity-tab invoice like dues: it neither expires a member nor shields their dues', async () => {
    /** A roll-up invoice of the activity tab: no tier, its own charge has source TAB. */
    const tabInvoice = async (memberId: string, daysOverdue: number) => {
      const invoice = await createInvoice(t.boardCtx, {
        memberId,
        lines: [{ description: 'Activiteiten', quantity: 1, unitCents: 2_000 }],
        sendEmail: false,
      } as never);
      const dueAt = new Date(Date.now() - daysOverdue * DAY);
      await systemClient().invoice.update({ where: { id: invoice.id }, data: { dueAt } });
      await systemClient().charge.update({
        where: { id: invoice.chargeId! },
        data: { dueAt, source: 'TAB' },
      });
      return invoice.id;
    };

    // Only an overdue tab invoice (and a live membership): no warning, no expiry.
    const tabOnly = await owing('tabonly', 0);
    await voidInvoice(t.boardCtx, tabOnly.invoiceId, 'not relevant here');
    await tabInvoice(tabOnly.memberId, 90);
    await processUnpaidDues(t.tenant);
    await warningDatePassed(tabOnly.memberId);
    await processUnpaidDues(t.tenant);
    expect(await mails(tabOnly.memberId, WARNING)).toHaveLength(0);
    expect((await member(tabOnly.memberId)).status).toBe('ACTIVE');

    // Overdue dues plus a partly paid tab invoice: the tab payment does not hold off the dues warning.
    const both = await owing('tabpartial', 45);
    const tabId = await tabInvoice(both.memberId, 45);
    await markInvoicePaid(t.boardCtx, tabId, { amountCents: 500, method: 'BANK_TRANSFER' });
    await processUnpaidDues(t.tenant);
    const [warning] = await mails(both.memberId, WARNING);
    expect((warning?.payload as { invoiceId?: string } | undefined)?.invoiceId).toBe(
      both.invoiceId,
    );
  });

  it('reactivates by payment, and only the members it deactivated itself', async () => {
    const paying = await owing('pays', 45);
    const handMade = await owing('handmade', 45);
    await processUnpaidDues(t.tenant);
    await warningDatePassed(paying.memberId);
    await warningDatePassed(handMade.memberId);
    await processUnpaidDues(t.tenant);
    expect((await member(paying.memberId)).status).toBe('INACTIVE');

    // The board marked this one inactive by hand before the job got to them: no automatic comeback.
    const manual = await owing('boardmade', 45);
    await updateMemberAsBoard(t.boardCtx, manual.memberId, {
      status: 'INACTIVE',
      statusReason: 'Year abroad',
    });
    await markInvoicePaid(t.boardCtx, manual.invoiceId, { method: 'BANK_TRANSFER' });
    expect((await member(manual.memberId)).status).toBe('INACTIVE');
    expect(await mails(manual.memberId, 'member.welcome-back')).toHaveLength(0);

    // A partial payment is not enough.
    await markInvoicePaid(t.boardCtx, paying.invoiceId, {
      amountCents: 1_000,
      method: 'BANK_TRANSFER',
    });
    expect((await member(paying.memberId)).status).toBe('INACTIVE');

    await markInvoicePaid(t.boardCtx, paying.invoiceId, { method: 'BANK_TRANSFER' });
    const back = await member(paying.memberId);
    expect(back.status).toBe('ACTIVE');
    expect(back.unpaidExpiredAt).toBeNull();
    expect((await memberships(paying.memberId)).map((m) => m.status)).toEqual(['ACTIVE']);
    expect((await history(paying.memberId)).at(-1)).toMatchObject({
      fromStatus: 'INACTIVE',
      toStatus: 'ACTIVE',
      reason: 'Paid outstanding contribution',
    });
    expect(await mails(paying.memberId, 'member.welcome-back')).toHaveLength(1);
    expect(
      await systemClient().auditLog.count({
        where: {
          tenantId: t.tenant.id,
          action: 'member.reactivated_after_payment',
          entityId: paying.memberId,
        },
      }),
    ).toBe(1);
  });

  it('stays inactive while another dues invoice is overdue past the grace period, and a write-off counts', async () => {
    const both = await owing('two', 90);
    const second = await createInvoice(t.boardCtx, {
      memberId: both.memberId,
      lines: [{ description: 'Contributie vorig jaar', quantity: 1, unitCents: 5_000 }],
      sendEmail: false,
    } as never);
    const dueAt = new Date(Date.now() - 80 * DAY);
    await systemClient().invoice.update({ where: { id: second.id }, data: { dueAt, tierId } });
    await systemClient().charge.update({ where: { id: second.chargeId! }, data: { dueAt } });

    await processUnpaidDues(t.tenant);
    await warningDatePassed(both.memberId);
    await processUnpaidDues(t.tenant);
    expect((await member(both.memberId)).status).toBe('INACTIVE');

    await markInvoicePaid(t.boardCtx, both.invoiceId, { method: 'BANK_TRANSFER' });
    expect((await member(both.memberId)).status).toBe('INACTIVE'); // the 80-day invoice is still open

    await voidInvoice(t.boardCtx, second.id, 'written off');
    expect((await member(both.memberId)).status).toBe('ACTIVE');
  });

  it('gives a manually reactivated member a fresh warning instead of deactivating again', async () => {
    const late = await owing('boardsteps', 45);
    await processUnpaidDues(t.tenant);
    await warningDatePassed(late.memberId);
    await processUnpaidDues(t.tenant);
    expect((await member(late.memberId)).status).toBe('INACTIVE');

    await updateMemberAsBoard(t.boardCtx, late.memberId, {
      status: 'ACTIVE',
      statusReason: 'Reactivated manually by the board',
    });
    const reactivated = await member(late.memberId);
    expect(reactivated.status).toBe('ACTIVE');
    expect(reactivated.unpaidExpiredAt).toBeNull();
    expect((await memberships(late.memberId)).map((m) => m.status)).toEqual(['ACTIVE']);

    const result = await processUnpaidDues(t.tenant);
    expect(result.expired).toBe(0);
    expect(await mails(late.memberId, WARNING)).toHaveLength(2);
    expect((await member(late.memberId)).status).toBe('ACTIVE');
  });
});
