import { type Prisma, type UnitOfWork } from '@memberadmin/database';
import type { ServiceContext } from '../context';
import { loadBillingSettings } from './billing-settings-service';

/**
 * Tab items: creating, withdrawing and releasing them. Kept apart from the
 * run/reading code (`tab-service.ts`) so the signup and invoice services can
 * use it without importing the invoice creation they are called from.
 * See `tab-service.ts` for the money model.
 */

const TAB_STATUS = 'ON_TAB' as const;

// --- Settings ------------------------------------------------------------------------

export interface TabSettings {
  mode: 'OFF' | 'MONTHLY' | 'QUARTERLY' | 'MANUAL';
  billingDay: number;
  minimumCents: number;
}

export async function loadTabSettings(
  tenantId: string,
  tx?: UnitOfWork['tx'],
): Promise<TabSettings> {
  const settings = await loadBillingSettings(tenantId, tx);
  return {
    mode: settings.tabMode,
    billingDay: settings.tabBillingDay,
    minimumCents: settings.tabMinimumCents,
  };
}

// --- Item creation and retraction (used by the signup flow) --------------------------------

export interface ActivityChargeInput {
  memberId: string;
  signupId: string;
  title: string;
  startsAt: Date;
  priceCents: number;
  seats: number;
  currency: string;
}

/**
 * The cost of a signup. With a tab it is an `ON_TAB` item; without one it is
 * the loose charge the member pays from `/payments`, as before.
 */
export async function createActivityCharge(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: ActivityChargeInput,
): Promise<{ chargeId: string; onTab: boolean }> {
  const { mode } = await loadTabSettings(ctx.tenant.id, uow.tx);
  const onTab = mode !== 'OFF';
  const charge = await uow.tx.charge.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: input.memberId,
      signupId: input.signupId,
      source: 'ACTIVITY',
      status: onTab ? TAB_STATUS : 'OPEN',
      description: input.title,
      amountCents: input.priceCents * input.seats,
      currency: input.currency,
      dueAt: onTab ? null : input.startsAt,
    },
    select: { id: true },
  });
  return { chargeId: charge.id, onTab };
}

/**
 * Withdraws the costs of a cancelled signup or activity:
 *  - unpaid loose charges and tab items that were not invoiced yet are voided;
 *  - items already invoiced get a negative credit item on the tab, so the next
 *    invoice (or the member's final one) takes it off. Each invoiced item is
 *    credited once (`voidedAt` marks it).
 */
export async function retractActivityCharges(
  uow: UnitOfWork,
  ctx: ServiceContext,
  where: { signupId: string } | { activityId: string },
): Promise<void> {
  const scope: Prisma.ChargeWhereInput =
    'signupId' in where
      ? { signupId: where.signupId }
      : { signup: { activityId: where.activityId } };
  const now = new Date();

  await uow.tx.charge.updateMany({
    where: { ...scope, status: { in: ['OPEN', 'PARTIALLY_PAID', TAB_STATUS] } },
    data: { status: 'VOID', voidedAt: now },
  });

  // Read after the update: a run that claimed an item first has committed by now.
  const invoiced = await uow.tx.charge.findMany({
    where: { ...scope, source: 'ACTIVITY', status: 'INVOICED', voidedAt: null },
    select: {
      id: true,
      memberId: true,
      signupId: true,
      description: true,
      amountCents: true,
      currency: true,
    },
  });
  for (const item of invoiced) {
    await uow.tx.charge.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId: item.memberId,
        signupId: item.signupId,
        source: 'ACTIVITY',
        status: TAB_STATUS,
        description: item.description,
        amountCents: -item.amountCents,
        currency: item.currency,
      },
    });
    await uow.tx.charge.update({ where: { id: item.id }, data: { voidedAt: now } });
  }
}

/**
 * Called when a tab invoice is voided or credited. Void: the invoice should
 * never have existed, so its items go back on the tab and are billed again.
 * Credit: the debt is cancelled, so are its items.
 */
export async function releaseTabItemsOfInvoice(
  uow: UnitOfWork,
  invoiceId: string,
  outcome: 'VOID' | 'CREDITED',
): Promise<void> {
  const rollups = await uow.tx.charge.findMany({
    where: { invoiceId, source: 'TAB' },
    select: { id: true },
  });
  if (rollups.length === 0) return;
  const ids = rollups.map((row) => row.id);
  if (outcome === 'VOID') {
    await uow.tx.charge.updateMany({
      where: { rolledUpIntoId: { in: ids }, status: 'INVOICED', voidedAt: null },
      data: { status: TAB_STATUS, rolledUpIntoId: null },
    });
    // Items that were credited after being invoiced: the credit item and the item cancel out, drop both.
    const credited = await uow.tx.charge.findMany({
      where: { rolledUpIntoId: { in: ids }, status: 'INVOICED', voidedAt: { not: null } },
      select: { id: true, signupId: true, amountCents: true },
    });
    for (const item of credited) {
      await uow.tx.charge.updateMany({
        where: { signupId: item.signupId, status: TAB_STATUS, amountCents: -item.amountCents },
        data: { status: 'VOID', voidedAt: new Date() },
      });
      await uow.tx.charge.update({
        where: { id: item.id },
        data: { status: 'VOID', rolledUpIntoId: null },
      });
    }
  } else {
    await uow.tx.charge.updateMany({
      where: { rolledUpIntoId: { in: ids }, status: 'INVOICED' },
      data: { status: 'VOID', voidedAt: new Date() },
    });
  }
}
