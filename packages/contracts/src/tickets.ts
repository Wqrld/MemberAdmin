import { z } from 'zod';
import { emailSchema, moneyCentsSchema } from './common';

/**
 * Public ticketing for non-members (docs/public-ticketing.md).
 *
 * Per activity the board defines ticket types; anyone can buy one type x
 * quantity per order without an account, pays by iDEAL, and gets one QR code
 * for the party.
 */

export const TICKET_MAX_PER_ORDER = 20;
/** How long seats stay held while the buyer pays. */
export const TICKET_HOLD_MINUTES = 15;

export const ticketOrderStatusSchema = z.enum(['PENDING', 'PAID', 'EXPIRED', 'CANCELLED']);
export type TicketOrderStatus = z.infer<typeof ticketOrderStatusSchema>;

const ticketTypeFields = {
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).nullish(),
  priceCents: moneyCentsSchema,
  /** null = only the activity capacity limits it. */
  quota: z.number().int().min(0).max(100_000).nullish(),
  membersOnly: z.boolean().default(false),
  maxPerOrder: z.number().int().min(1).max(TICKET_MAX_PER_ORDER).default(10),
  salesStartAt: z.coerce.date().nullish(),
  salesEndAt: z.coerce.date().nullish(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
};

function checkWindow(
  value: { salesStartAt?: Date | null | undefined; salesEndAt?: Date | null | undefined },
  ctx: z.RefinementCtx,
): void {
  if (value.salesStartAt && value.salesEndAt && value.salesEndAt <= value.salesStartAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['salesEndAt'],
      message: 'Sales must end after they start',
    });
  }
}

export const createTicketTypeSchema = z.object(ticketTypeFields).superRefine(checkWindow);
export type CreateTicketTypeInput = z.infer<typeof createTicketTypeSchema>;

export const updateTicketTypeSchema = z
  .object({
    name: ticketTypeFields.name.optional(),
    description: ticketTypeFields.description,
    priceCents: moneyCentsSchema.optional(),
    quota: ticketTypeFields.quota,
    membersOnly: z.boolean().optional(),
    maxPerOrder: z.number().int().min(1).max(TICKET_MAX_PER_ORDER).optional(),
    salesStartAt: ticketTypeFields.salesStartAt,
    salesEndAt: ticketTypeFields.salesEndAt,
    sortOrder: ticketTypeFields.sortOrder,
  })
  .superRefine(checkWindow);
export type UpdateTicketTypeInput = z.infer<typeof updateTicketTypeSchema>;

/** Board view of a ticket type. */
export interface TicketTypeView {
  id: string;
  activityId: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  quota: number | null;
  membersOnly: boolean;
  maxPerOrder: number;
  salesStartAt: string | null;
  salesEndAt: string | null;
  sortOrder: number;
  archivedAt: string | null;
  /** Paid tickets. */
  soldCount: number;
  /** Seats held by orders still waiting for payment. */
  heldCount: number;
}

export type TicketOfferState = 'ON_SALE' | 'SOLD_OUT' | 'NOT_YET' | 'ENDED' | 'MEMBERS_ONLY';

/** What the public activity page shows per type. */
export interface TicketOfferType {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  membersOnly: boolean;
  /** Most the caller can buy now: max per order, capped by what is left. */
  maxQuantity: number;
  /** Tickets left of this type (quota and capacity), null = no limit. */
  left: number | null;
  state: TicketOfferState;
  salesStartAt: string | null;
  salesEndAt: string | null;
}

export interface TicketOfferView {
  activity: {
    id: string;
    title: string;
    startsAt: string;
    endsAt: string;
    timezone: string;
    locationName: string | null;
    status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'COMPLETED';
  };
  /** False when nothing can be bought (cancelled, started, nothing on sale). */
  open: boolean;
  holdMinutes: number;
  types: TicketOfferType[];
  /** Prefill for a signed-in member. */
  buyer: { name: string; email: string } | null;
}

export const ticketCheckoutSchema = z.object({
  ticketTypeId: z.string().uuid(),
  quantity: z.number().int().min(1).max(TICKET_MAX_PER_ORDER),
  buyerName: z.string().trim().min(2).max(120),
  buyerEmail: emailSchema,
  locale: z.enum(['en', 'nl']).optional(),
  /** Bot protection, same scheme as the public sign-up form. */
  proof: z
    .object({
      token: z.string().max(2000),
      number: z.number().int().min(0),
      website: z.string().max(200).optional(),
    })
    .optional(),
});
export type TicketCheckoutInput = z.infer<typeof ticketCheckoutSchema>;

export interface TicketCheckoutResult {
  /** Capability for `/tickets/<orderToken>`; also the QR content once paid. */
  orderToken: string;
  status: 'PENDING' | 'PAID';
  /** Mollie checkout; null for free tickets. */
  checkoutUrl: string | null;
}

export const ticketOrderTokenParamSchema = z.object({ token: z.string().min(10).max(600) });

/** The buyer's order page: no surname, no email. */
export interface TicketOrderPublicView {
  status: TicketOrderStatus;
  /** State of the latest payment attempt, for the return page. */
  payment: 'NONE' | 'OPEN' | 'PAID' | 'FAILED';
  firstName: string;
  ticketTypeName: string;
  quantity: number;
  totalCents: number;
  currency: string;
  holdExpiresAt: string;
  /** PENDING and the hold still runs: the buyer may try paying again. */
  canRetry: boolean;
  activity: TicketOfferView['activity'] & { locationAddress: string | null };
  associationName: string;
  /** Only once paid. */
  qrPayload: string | null;
  checkedInAt: string | null;
  arrivedCount: number | null;
  /** ACTIVITY_CANCELLED, REFUNDED_BY_BOARD, LATE_PAYMENT_NO_SEAT, ... */
  cancelReason: string | null;
  refund: { status: string; amountCents: number } | null;
}

export const refundTicketOrderSchema = z.object({
  /** Only record that the money went back by other means. */
  manual: z.boolean().default(false),
  reason: z.string().trim().max(300).optional(),
});
export type RefundTicketOrderInput = z.infer<typeof refundTicketOrderSchema>;

export interface TicketOrderAdminView {
  id: string;
  /** Short reference used in the journal and on the sales page, `T-xxxxxxxx`. */
  reference: string;
  status: TicketOrderStatus;
  ticketTypeId: string;
  ticketTypeName: string;
  quantity: number;
  totalCents: number;
  currency: string;
  /** null once purged. */
  buyerName: string | null;
  buyerEmail: string | null;
  memberId: string | null;
  purged: boolean;
  createdAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  checkedInAt: string | null;
  arrivedCount: number | null;
  payment: {
    id: string;
    status: string;
    amountCents: number;
    refundedCents: number;
    refundStatus: string | null;
  } | null;
  /** Cancelled but the money is not (fully) back yet. */
  refundNeeded: boolean;
}

export interface TicketSalesView {
  activity: {
    id: string;
    title: string;
    startsAt: string;
    status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'COMPLETED';
    capacity: number | null;
    /** Member signups + ticket holds and sales. */
    registeredCount: number;
  };
  types: Array<TicketTypeView & { revenueCents: number }>;
  totals: {
    soldTickets: number;
    heldTickets: number;
    grossCents: number;
    refundedCents: number;
    netCents: number;
    currency: string;
    refundsNeeded: number;
  };
  orders: TicketOrderAdminView[];
}
