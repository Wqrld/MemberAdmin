import { describe, expect, it } from 'vitest';
import {
  formatCreditNoteNumber,
  liveChargeStatus,
  netCents,
  openCents,
  overpaidCents,
  planRefundRelease,
} from '../src/finance/invoice-amounts';

describe('invoice amounts', () => {
  it('subtracts credit notes before payments', () => {
    const invoice = { totalCents: 10_000, creditedCents: 2_500, paidCents: 5_000 };
    expect(netCents(invoice)).toBe(7_500);
    expect(openCents(invoice)).toBe(2_500);
    expect(overpaidCents(invoice)).toBe(0);
  });

  it('shows what was paid beyond the credited amount as overpaid, never as negative open', () => {
    const invoice = { totalCents: 10_000, creditedCents: 10_000, paidCents: 4_000 };
    expect(openCents(invoice)).toBe(0);
    expect(overpaidCents(invoice)).toBe(4_000);
  });

  it('derives a live charge status', () => {
    expect(liveChargeStatus({ amountCents: 100, paidCents: 0 })).toBe('OPEN');
    expect(liveChargeStatus({ amountCents: 100, paidCents: 40 })).toBe('PARTIALLY_PAID');
    expect(liveChargeStatus({ amountCents: 100, paidCents: 100 })).toBe('PAID');
    expect(liveChargeStatus({ amountCents: 0, paidCents: 0 })).toBe('PAID');
  });

  it('numbers credit notes', () => {
    expect(formatCreditNoteNumber(2026, 3)).toBe('C2026-0003');
  });
});

describe('refund release plan', () => {
  const slice = (id: string, allocatedCents: number, chargeOverpaidCents = 0) => ({
    allocationId: id,
    chargeId: `charge-${id}`,
    allocatedCents,
    chargeOverpaidCents,
  });

  it('takes unallocated money first, so an overpayment refund leaves the invoice paid', () => {
    expect(planRefundRelease(1_000, 1_500, [slice('a', 5_000)])).toEqual({
      fromUnallocatedCents: 1_000,
      releases: [],
    });
  });

  it('then the overpaid part of a credited charge, then reopens the debt', () => {
    const plan = planRefundRelease(6_000, 500, [slice('a', 5_000), slice('b', 3_000, 2_000)]);
    expect(plan.fromUnallocatedCents).toBe(500);
    // 2,000 overpaid on b first, then 3,500 from a (in order), b keeps its remaining 1,000.
    expect(plan.releases).toEqual([
      { allocationId: 'a', chargeId: 'charge-a', cents: 3_500 },
      { allocationId: 'b', chargeId: 'charge-b', cents: 2_000 },
    ]);
  });

  it('never takes more than was allocated, and ignores a negative unallocated amount', () => {
    const plan = planRefundRelease(9_000, -200, [slice('a', 1_000, 5_000)]);
    expect(plan).toEqual({
      fromUnallocatedCents: 0,
      releases: [{ allocationId: 'a', chargeId: 'charge-a', cents: 1_000 }],
    });
  });
});
