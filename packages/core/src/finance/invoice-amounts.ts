/**
 * Invoice arithmetic. An invoice's total never changes after issue; credit notes reduce what is
 * owed instead. Every place that asks "how much is still open?" goes through these helpers so a
 * partial credit is never forgotten.
 */

export interface InvoiceAmounts {
  totalCents: number;
  creditedCents: number;
  paidCents: number;
}

/** What the member owes on the invoice after credit notes: total minus credited. */
export const netCents = (invoice: Pick<InvoiceAmounts, 'totalCents' | 'creditedCents'>): number =>
  Math.max(0, invoice.totalCents - invoice.creditedCents);

/** Still to pay: net minus what was received. Never negative. */
export const openCents = (invoice: InvoiceAmounts): number =>
  Math.max(0, netCents(invoice) - invoice.paidCents);

/** Received beyond the net amount (after a credit, or an overpayment): to be refunded. */
export const overpaidCents = (invoice: InvoiceAmounts): number =>
  Math.max(0, invoice.paidCents - netCents(invoice));

/** Status of a charge from its amounts, for charges that are still live (not VOID/REFUNDED). */
export const liveChargeStatus = (charge: {
  amountCents: number;
  paidCents: number;
}): 'OPEN' | 'PARTIALLY_PAID' | 'PAID' =>
  charge.paidCents >= charge.amountCents
    ? 'PAID'
    : charge.paidCents > 0
      ? 'PARTIALLY_PAID'
      : 'OPEN';

export const formatCreditNoteNumber = (year: number, sequence: number): string =>
  `C${year}-${String(sequence).padStart(4, '0')}`;

export interface AllocationSlice {
  allocationId: string;
  chargeId: string;
  allocatedCents: number;
  /** Charge's paid amount beyond what it owes (after a credit). */
  chargeOverpaidCents: number;
}

export interface ReleasePlan {
  /** Taken from money that was never allocated (an overpayment kept on the payment). */
  fromUnallocatedCents: number;
  releases: Array<{ allocationId: string; chargeId: string; cents: number }>;
}

/**
 * Decides which allocations a refund takes back. Order: money that was never allocated, then the
 * part of allocations that overpays a (credited) charge, then the rest, which reopens the debt.
 * The last step is what makes "refunded without a credit note" visible as an open invoice again.
 */
export function planRefundRelease(
  refundCents: number,
  unallocatedCents: number,
  slices: AllocationSlice[],
): ReleasePlan {
  let left = refundCents;
  const fromUnallocatedCents = Math.min(left, Math.max(0, unallocatedCents));
  left -= fromUnallocatedCents;
  const taken = new Map<string, number>();
  const take = (slice: AllocationSlice, max: number) => {
    const already = taken.get(slice.allocationId) ?? 0;
    const cents = Math.min(left, max, slice.allocatedCents - already);
    if (cents <= 0) return;
    taken.set(slice.allocationId, already + cents);
    left -= cents;
  };
  for (const slice of slices) if (left > 0) take(slice, slice.chargeOverpaidCents);
  for (const slice of slices) if (left > 0) take(slice, slice.allocatedCents);
  const releases = slices
    .filter((s) => taken.has(s.allocationId))
    .map((s) => ({
      allocationId: s.allocationId,
      chargeId: s.chargeId,
      cents: taken.get(s.allocationId)!,
    }));
  return { fromUnallocatedCents, releases };
}
