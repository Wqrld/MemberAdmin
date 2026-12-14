import { z } from 'zod';
import { uuidSchema } from './common';

/**
 * Check-in at the door.
 *
 * One QR code per signup (not per guest). Staff scan it, the whole party
 * (member + guests) is checked in at once, and the headcount can be corrected
 * afterwards when fewer people showed up. See `docs/checkin.md`.
 */

/** What a scan or a manual check-in came to. */
export const checkInOutcomeSchema = z.enum([
  'CHECKED_IN',
  'ALREADY_CHECKED_IN',
  'NOT_REGISTERED',
  'WAITLISTED',
  'WRONG_ACTIVITY',
  'ACTIVITY_CANCELLED',
  'INVALID_CODE',
  /** Public ticket order still waiting for payment, or its hold expired. */
  'TICKET_NOT_PAID',
  /** Public ticket order cancelled or refunded. */
  'TICKET_CANCELLED',
]);
export type CheckInOutcome = z.infer<typeof checkInOutcomeSchema>;

/** Traffic light for the scanner: green lets them in, amber needs a look, red does not. */
export type CheckInTone = 'success' | 'warning' | 'error';

export const CHECK_IN_TONES: Record<CheckInOutcome, CheckInTone> = {
  CHECKED_IN: 'success',
  ALREADY_CHECKED_IN: 'warning',
  NOT_REGISTERED: 'warning',
  WAITLISTED: 'warning',
  WRONG_ACTIVITY: 'warning',
  ACTIVITY_CANCELLED: 'error',
  INVALID_CODE: 'error',
  TICKET_NOT_PAID: 'warning',
  TICKET_CANCELLED: 'error',
};

export const scanCheckInSchema = z.object({
  /** The scanned text: a bare token or the ticket URL printed in the QR code. */
  code: z.string().trim().min(10).max(600),
  /** Defaults to the whole party; staff can correct it afterwards. */
  arrivedCount: z.number().int().min(1).max(100).optional(),
});
export type ScanCheckInInput = z.infer<typeof scanCheckInSchema>;

/** Walk-up or manual fallback: no QR, the member is found by name. */
export const manualCheckInSchema = z.object({
  memberId: uuidSchema,
  arrivedCount: z.number().int().min(1).max(100).optional(),
});
export type ManualCheckInInput = z.infer<typeof manualCheckInSchema>;

export const updateCheckInSchema = z.object({
  arrivedCount: z.number().int().min(1).max(100),
});
export type UpdateCheckInInput = z.infer<typeof updateCheckInSchema>;

/** A relative change, so two devices at two doors never overwrite each other. */
export const walkInGuestsSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-50)
    .max(50)
    .refine((value) => value !== 0, 'delta must not be zero'),
});
export type WalkInGuestsInput = z.infer<typeof walkInGuestsSchema>;

export const checkInSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(80),
});

export const ticketTokenParamSchema = z.object({ token: z.string().min(10).max(600) });

/** WALKIN: not signed up in advance; staff added them at the door. */
export type CheckInMethod = 'QR' | 'MANUAL' | 'WALKIN';

export interface CheckInMember {
  id: string;
  displayName: string;
  /** Only when the member gave photo consent. */
  photoUrl: string | null;
}

export interface CheckInPayment {
  /** Informational only: it never blocks entry. ON_TAB = billed afterwards. */
  status: 'NONE' | 'OPEN' | 'PAID' | 'ON_TAB';
  openAmountCents: number;
}

export interface CheckInResult {
  outcome: CheckInOutcome;
  tone: CheckInTone;
  signupId: string | null;
  member: CheckInMember | null;
  /** Seats booked: the member plus registered guests. */
  expectedCount: number;
  /** Who came; null unless checked in. */
  arrivedCount: number | null;
  checkedInAt: string | null;
  checkedInByName: string | null;
  method: CheckInMethod | null;
  payment: CheckInPayment;
  /** WRONG_ACTIVITY: the activity the code actually belongs to. */
  otherActivity: { id: string; title: string } | null;
  /** Set when a public ticket (docs/public-ticketing.md) was scanned; `member` is null then. */
  ticket?: CheckInTicket | null;
  /** Live totals after this action, so the scanner counter needs no extra round trip. */
  totals: CheckInTotals;
}

/** A scanned public ticket order: what the door needs to see. */
export interface CheckInTicket {
  orderId: string;
  holderFirstName: string;
  ticketTypeName: string;
  quantity: number;
}

export interface CheckInTotals {
  expectedPeople: number;
  arrivedPeople: number;
  checkedInSignups: number;
  totalSignups: number;
  walkInGuests: number;
  /** Paid public ticket orders (already included in expectedPeople/arrivedPeople). */
  tickets?: {
    orders: number;
    checkedInOrders: number;
    expectedPeople: number;
    arrivedPeople: number;
  };
}

export interface CheckInEntry {
  signupId: string;
  member: CheckInMember;
  expectedCount: number;
  arrivedCount: number;
  checkedInAt: string;
  checkedInByName: string | null;
  method: CheckInMethod;
}

export interface CheckInSummary {
  activity: {
    id: string;
    title: string;
    startsAt: string;
    endsAt: string;
    timezone: string;
    locationName: string | null;
    status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'COMPLETED';
  };
  totals: CheckInTotals;
  /** Newest first. */
  recent: CheckInEntry[];
}

export interface CheckInSearchHit {
  member: CheckInMember;
  /** Where this person stands for this activity. */
  state: 'NOT_SIGNED_UP' | 'REGISTERED' | 'CHECKED_IN' | 'WAITLISTED';
  signupId: string | null;
  expectedCount: number;
  arrivedCount: number | null;
}

/** An activity the caller may check people in at (the scanner start page). */
export interface CheckInActivityItem {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  locationName: string | null;
  totals: CheckInTotals;
}

/** A member's own entry ticket. */
export interface TicketView {
  signupId: string;
  activity: {
    id: string;
    title: string;
    startsAt: string;
    endsAt: string;
    /** IANA zone the organiser authored the times in. */
    timezone: string;
    locationName: string | null;
    status: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'COMPLETED';
  };
  status: 'REGISTERED' | 'ATTENDED';
  guestCount: number;
  /** Member plus guests. */
  expectedCount: number;
  arrivedCount: number | null;
  checkedInAt: string | null;
  /** The text encoded in the QR code. */
  qrPayload: string;
  /** Page that shows this ticket without logging in (linked from the email). */
  url: string;
}

/** What the unauthenticated ticket page may show: no surname, no contact details. */
export interface PublicTicketView {
  state: 'VALID' | 'CHECKED_IN' | 'WAITLISTED' | 'CANCELLED' | 'ACTIVITY_CANCELLED';
  /** Null when the association uses privacy mode (docs/privacy-mode.md): show "Your ticket". */
  firstName: string | null;
  activityTitle: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  locationName: string | null;
  expectedCount: number;
  associationName: string;
  qrPayload: string;
}
