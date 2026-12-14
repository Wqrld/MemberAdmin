import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvoice, voidInvoice } from '../src/services/invoice-service';
import { queuePaymentReminders } from '../src/services/payment-reminder-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const DAY = 86_400_000;

describe.skipIf(!available)('overdue payment reminders', () => {
  let t: TestTenant;
  const stamp = Date.now();

  const overdueInvoice = async (name: string, daysOverdue: number) => {
    const memberId = await t.createMember(`${name}-${stamp}@rem.test`);
    const invoice = await createInvoice(t.boardCtx, {
      memberId,
      lines: [{ description: 'Contributie', quantity: 1, unitCents: 5_000 }],
      sendEmail: false,
    } as never);
    const dueAt = new Date(Date.now() - daysOverdue * DAY);
    await systemClient().invoice.update({ where: { id: invoice.id }, data: { dueAt } });
    await systemClient().charge.update({ where: { id: invoice.chargeId! }, data: { dueAt } });
    return { ...invoice, memberId };
  };
  const remindersFor = (memberId: string) =>
    systemClient().emailMessage.findMany({
      where: { memberId, template: 'payment.reminder' },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('rem');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('reminds once, repeats weekly, stops after three, skips fresh, void and in-flight debts', async () => {
    const late = await overdueInvoice('late', 10);
    const fresh = await overdueInvoice('fresh', 1);
    const voided = await overdueInvoice('void', 10);
    await voidInvoice(t.boardCtx, voided.id, 'oops');

    expect(await queuePaymentReminders(t.tenant)).toBe(1);
    const first = await remindersFor(late.memberId);
    expect(first).toHaveLength(1);
    expect(first[0]!.payload).toMatchObject({ chargeId: late.chargeId });
    expect(await remindersFor(fresh.memberId)).toHaveLength(0);
    expect(await remindersFor(voided.memberId)).toHaveLength(0);

    // Running again the same day must not mail again.
    expect(await queuePaymentReminders(t.tenant)).toBe(0);

    // A week later: second and third reminder, then nothing more.
    await systemClient().emailMessage.updateMany({
      where: { memberId: late.memberId, template: 'payment.reminder' },
      data: { createdAt: new Date(Date.now() - 20 * DAY) },
    });
    expect(await queuePaymentReminders(t.tenant)).toBe(1); // 2nd
    await systemClient().emailMessage.updateMany({
      where: { memberId: late.memberId, template: 'payment.reminder' },
      data: { createdAt: new Date(Date.now() - 20 * DAY) },
    });
    expect(await queuePaymentReminders(t.tenant)).toBe(1); // 3rd
    await systemClient().emailMessage.updateMany({
      where: { memberId: late.memberId, template: 'payment.reminder' },
      data: { createdAt: new Date(Date.now() - 20 * DAY) },
    });
    expect(await queuePaymentReminders(t.tenant)).toBe(0);
    expect(await remindersFor(late.memberId)).toHaveLength(3);
  });

  it('does not nag a member whose direct debit is already in a pending batch', async () => {
    const inFlight = await overdueInvoice('flight', 10);
    const db = systemClient();
    const batch = await db.collectionBatch.create({
      data: {
        tenantId: t.tenant.id,
        messageId: `COL-REM-${stamp}`,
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
        reference: `M-${stamp}`,
        status: 'ACTIVE',
        sequence: 'RCUR',
        signedAt: new Date(),
        signedVia: 'PAPER',
        ibanEncrypted: Buffer.from('x'),
        ibanHash: `h-${stamp}`,
        accountHolder: 'X',
      } as never,
      select: { id: true },
    });
    await db.collectionItem.create({
      data: {
        tenantId: t.tenant.id,
        batchId: batch.id,
        invoiceId: inFlight.id,
        mandateId: mandate.id,
        amountCents: 5_000,
        sequence: 'RCUR',
        endToEndId: inFlight.number,
        remittance: inFlight.number,
        status: 'PENDING',
      } as never,
    });
    expect(await queuePaymentReminders(t.tenant)).toBe(0);
    expect(await remindersFor(inFlight.memberId)).toHaveLength(0);
  });
});
