import { z } from 'zod';
import { uuidSchema } from './common';

/**
 * The activity tab: what a member owes for activities that has not been
 * invoiced yet. Paid signups (and guests) land here when the association
 * collects "afterwards"; a periodic run turns each member's open items into
 * ONE invoice, collected by direct debit when there is a mandate, else by pay
 * link. See `docs/mvp-progress.md` (Activity tab).
 */

export const tabModeSchema = z.enum(['OFF', 'MONTHLY', 'QUARTERLY', 'MANUAL']);
export type TabMode = z.infer<typeof tabModeSchema>;

/** How the roll-up invoice will be collected for this member. */
export const tabCollectionMethodSchema = z.enum(['DIRECT_DEBIT', 'PAYMENT_LINK']);
export type TabCollectionMethod = z.infer<typeof tabCollectionMethodSchema>;

export interface TabItemView {
  /** The tab item's charge id. */
  id: string;
  /** ACTIVITY = a signup cost; CREDIT = a cancelled signup that was already invoiced. */
  kind: 'ACTIVITY' | 'CREDIT';
  description: string;
  activityId: string | null;
  activityTitle: string | null;
  startsAt: string | null;
  guestCount: number;
  /** Negative for credits. */
  amountCents: number;
  /** The activity has started, so this item is billed in the next run. */
  billable: boolean;
}

export interface MemberTabView {
  mode: TabMode;
  currency: string;
  items: TabItemView[];
  /** Everything on the tab, credits included. */
  totalCents: number;
  /** Part of the total that the next run bills (activities that have started). */
  billableCents: number;
  /** Next scheduled run (YYYY-MM-DD), null for manual billing or when nothing is scheduled. */
  nextBillingDate: string | null;
  collectionMethod: TabCollectionMethod;
  minimumCents: number;
  /** The billable amount stays below the association's minimum, so it rolls over. */
  belowMinimum: boolean;
}

// --- Board -----------------------------------------------------------------------

export interface TabMemberRow {
  memberId: string;
  displayName: string;
  itemCount: number;
  totalCents: number;
  billableCents: number;
  collectionMethod: TabCollectionMethod;
  /** Member is no longer an active member, so the tab is billed regardless of the minimum. */
  final: boolean;
}

export interface TabActivityRow {
  activityId: string;
  title: string;
  startsAt: string;
  itemCount: number;
  totalCents: number;
}

export interface TabOverview {
  mode: TabMode;
  currency: string;
  totalCents: number;
  billableCents: number;
  memberCount: number;
  nextBillingDate: string | null;
  members: TabMemberRow[];
  activities: TabActivityRow[];
}

/** Who still owes for one activity. */
export interface TabActivityDebtor {
  memberId: string;
  displayName: string;
  guestCount: number;
  amountCents: number;
  /** ON_TAB = not invoiced yet; OPEN / PAID mirror the invoice (or the loose charge). */
  state: 'ON_TAB' | 'OPEN' | 'PAID';
  invoiceNumber: string | null;
  invoiceId: string | null;
}

export interface TabActivityDetail {
  activityId: string;
  title: string;
  startsAt: string;
  debtors: TabActivityDebtor[];
}

export const tabRunParamsSchema = z.object({
  /** Limit the run to these members (default: everyone with a billable tab). */
  memberIds: z.array(uuidSchema).max(500).optional(),
  /** Bill amounts below the association's minimum too. */
  includeBelowMinimum: z.boolean().default(false),
  sendEmails: z.boolean().default(true),
});
export type TabRunParams = z.infer<typeof tabRunParamsSchema>;

export type TabSkipReason =
  | 'below_minimum'
  | 'credit_balance'
  | 'zero_total'
  | 'member_trashed'
  | 'member_anonymised'
  /** Items changed (cancelled or billed elsewhere) while the run was busy. */
  | 'changed';

export interface TabPlanItem {
  memberId: string;
  displayName: string;
  totalCents: number;
  lineCount: number;
  collectionMethod: TabCollectionMethod;
}

export interface TabPlanSkip {
  memberId: string;
  displayName: string;
  reason: TabSkipReason;
  totalCents: number;
}

export interface TabPlan {
  currency: string;
  invoiceCount: number;
  totalCents: number;
  items: TabPlanItem[];
  skipped: TabPlanSkip[];
}

// --- Bookkeeping journal export ---------------------------------------------------

export const journalExportQuerySchema = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
  })
  .refine((v) => v.to >= v.from, {
    message: 'The end date is before the start date',
    path: ['to'],
  });
export type JournalExportQuery = z.infer<typeof journalExportQuerySchema>;
