import { z } from 'zod';
import { moneyCentsSchema, paginationSchema, queryBooleanSchema, uuidSchema } from './common';
import { chargeSourceSchema, refundStatusSchema } from './billing';
import { bicSchema, ibanSchema, optionalIbanSchema } from './iban';

/**
 * Dues, invoices, SEPA direct debit, bank reconciliation, debtors (batch B3).
 * Money is integer cents in the tenant currency throughout.
 */

// --- SEPA creditor identifier -------------------------------------------------

/**
 * ISO 7064 mod 97-10 check on a SEPA creditor identifier
 * (`NL02ZZZ123456780000`): country + check digits + 3-char business code +
 * national identifier. The business code is excluded from the check.
 */
export function isValidCreditorId(value: string): boolean {
  const id = value.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28}$/.test(id)) return false;
  if (id.startsWith('NL') && !/^NL\d{2}[A-Z0-9]{3}\d{12}$/.test(id)) return false;
  const rearranged = id.slice(7) + id.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = char >= 'A' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

export const creditorIdSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() || null : value),
  z
    .string()
    .max(35)
    .refine(isValidCreditorId, 'Not a valid SEPA creditor identifier (incassant-ID)')
    .nullish(),
);

// --- Billing settings (creditor identity, invoice details) -----------------------

/** Income categories in the journal export; each can carry the association's ledger account. */
export const incomeCategorySchema = z.enum(['DUES', 'ACTIVITIES', 'TICKETS', 'OTHER']);
export type IncomeCategory = z.infer<typeof incomeCategorySchema>;

const ledgerCodeSchema = z.string().trim().max(20).nullish();
export const ledgerCodesSchema = z.object({
  DUES: ledgerCodeSchema,
  ACTIVITIES: ledgerCodeSchema,
  TICKETS: ledgerCodeSchema,
  OTHER: ledgerCodeSchema,
});
export type LedgerCodes = z.infer<typeof ledgerCodesSchema>;

export const updateBillingSettingsSchema = z.object({
  creditorId: creditorIdSchema,
  creditorName: z.string().trim().max(70).nullish(),
  creditorIban: optionalIbanSchema,
  creditorBic: bicSchema,
  addressLine1: z.string().trim().max(200).nullish(),
  addressLine2: z.string().trim().max(200).nullish(),
  postalCode: z.string().trim().max(16).nullish(),
  city: z.string().trim().max(120).nullish(),
  country: z.string().trim().length(2).toUpperCase().nullish(),
  kvkNumber: z.string().trim().max(20).nullish(),
  paymentTermDays: z.number().int().min(0).max(365).optional(),
  invoiceFooter: z.string().trim().max(1000).nullish(),
  collectionLeadDays: z.number().int().min(0).max(30).optional(),
  /** SEPA pre-notification period in days (2..30; 14 is the SEPA Core default). */
  preNotificationDays: z.number().int().min(2).max(30).optional(),
  /** Planned collection: days after the invoice date; null = not fixed (separate notice). */
  collectionOffsetDays: z.number().int().min(0).max(120).nullish(),
  /** Mark members INACTIVE when their dues stay unpaid (off unless the board turns it on). */
  expireUnpaidEnabled: z.boolean().optional(),
  /** Days after the due date before an unpaid dues invoice expires the membership. */
  expireUnpaidGraceDays: z.number().int().min(14).max(365).optional(),
  /** How activity costs are collected: straight away (OFF) or on a tab billed afterwards. */
  tabMode: z.enum(['OFF', 'MONTHLY', 'QUARTERLY', 'MANUAL']).optional(),
  /** Day of the month (1..28) the scheduled tab run bills. */
  tabBillingDay: z.number().int().min(1).max(28).optional(),
  /** A member's tab below this amount (cents) rolls over to the next run. */
  tabMinimumCents: z.number().int().min(0).max(100_000).optional(),
  /** Ledger account per income category, printed in the journal export. */
  ledgerCodes: ledgerCodesSchema.optional(),
});
export type UpdateBillingSettingsInput = z.infer<typeof updateBillingSettingsSchema>;

export const billingSettingsViewSchema = z.object({
  creditorId: z.string().nullable(),
  creditorName: z.string().nullable(),
  /** Full IBAN only with `payments:manage` / `settings:manage`, else null. */
  creditorIban: z.string().nullable(),
  creditorIbanMasked: z.string().nullable(),
  creditorBic: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  kvkNumber: z.string().nullable(),
  paymentTermDays: z.number().int(),
  invoiceFooter: z.string().nullable(),
  collectionLeadDays: z.number().int(),
  preNotificationDays: z.number().int(),
  collectionOffsetDays: z.number().int().nullable(),
  expireUnpaidEnabled: z.boolean(),
  expireUnpaidGraceDays: z.number().int(),
  tabMode: z.enum(['OFF', 'MONTHLY', 'QUARTERLY', 'MANUAL']),
  tabBillingDay: z.number().int(),
  tabMinimumCents: z.number().int(),
  ledgerCodes: z.object({
    DUES: z.string().nullable(),
    ACTIVITIES: z.string().nullable(),
    TICKETS: z.string().nullable(),
    OTHER: z.string().nullable(),
  }),
  /** Everything needed to collect by direct debit is filled in. */
  directDebitReady: z.boolean(),
});
export type BillingSettingsView = z.infer<typeof billingSettingsViewSchema>;

// --- Dues rules ------------------------------------------------------------------

export const duesPeriodSchema = z.enum(['YEARLY', 'SEMESTER', 'QUARTERLY', 'MONTHLY', 'ONE_TIME']);
export type DuesPeriodKind = z.infer<typeof duesPeriodSchema>;

/** `2026`, `2026-S1` (Jan-Jun), `2026-S2` (Jul-Dec), `2026-Q3`, `2026-03` or `once`. */
export const periodKeySchema = z
  .string()
  .regex(/^(?:\d{4}(?:-(?:S[12]|Q[1-4]|0[1-9]|1[0-2]))?|once)$/, 'Not a valid billing period');

export const ageDiscountSchema = z.object({
  /** Members at most this old on the reference date get the amount below. */
  maxAge: z.number().int().min(0).max(120),
  amountCents: moneyCentsSchema,
});
export type AgeDiscount = z.infer<typeof ageDiscountSchema>;

const monthDaySchema = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Use MM-DD');

export const createDuesRuleSchema = z.object({
  tierId: uuidSchema,
  name: z.string().trim().min(1).max(150).optional(),
  amountCents: moneyCentsSchema,
  period: duesPeriodSchema.default('YEARLY'),
  ageDiscounts: z.array(ageDiscountSchema).max(10).default([]),
  /** "MM-DD" the age is measured on. Null: first day of the billed period. */
  ageReferenceDate: monthDaySchema.nullish(),
  proRata: z.boolean().default(false),
});
export type CreateDuesRuleInput = z.infer<typeof createDuesRuleSchema>;

export const updateDuesRuleSchema = createDuesRuleSchema.omit({ tierId: true }).partial();
export type UpdateDuesRuleInput = z.infer<typeof updateDuesRuleSchema>;

export const duesRuleViewSchema = z.object({
  id: uuidSchema,
  tierId: uuidSchema,
  tierName: z.string(),
  name: z.string(),
  amountCents: z.number().int(),
  currency: z.string(),
  period: duesPeriodSchema,
  ageDiscounts: z.array(ageDiscountSchema),
  ageReferenceDate: z.string().nullable(),
  proRata: z.boolean(),
  archivedAt: z.date().nullable(),
});
export type DuesRuleView = z.infer<typeof duesRuleViewSchema>;

/** Worked example under a rule: "a 17-year-old on 1 September pays EUR ...". */
export const duesExampleSchema = z.object({
  amountCents: moneyCentsSchema,
  period: duesPeriodSchema,
  ageDiscounts: z.array(ageDiscountSchema).max(10).default([]),
  ageReferenceDate: monthDaySchema.nullish(),
  proRata: z.boolean().default(false),
  periodKey: periodKeySchema,
  dateOfBirth: z.coerce.date().nullish(),
  /** Membership start, to show pro-rata. Defaults to before the period. */
  membershipStartsAt: z.coerce.date().nullish(),
});
export type DuesExampleInput = z.infer<typeof duesExampleSchema>;

// --- Billing runs ------------------------------------------------------------------

export const billingRunParamsSchema = z.object({
  periodKey: periodKeySchema,
  /** Restrict to these tiers (default: every tier with a dues rule for this period type). */
  tierIds: z.array(uuidSchema).max(100).optional(),
  issueDate: z.coerce.date().optional(),
  /** Defaults to issue date + the association's payment term. */
  dueAt: z.coerce.date().optional(),
  sendEmails: z.boolean().default(true),
});
export type BillingRunParams = z.infer<typeof billingRunParamsSchema>;

export const billingRunStatusSchema = z.enum(['PENDING', 'RUNNING', 'COMPLETED', 'FAILED']);

export const skipReasonSchema = z.enum([
  'already_billed',
  'no_active_membership',
  'member_not_active',
  'zero_amount',
]);
export type SkipReason = z.infer<typeof skipReasonSchema>;

export const billingRunListQuerySchema = paginationSchema;

/** `GET /billing/runs/:id/items`: invoices created by the run, plus (first page only) skipped members. */
export interface BillingRunItems {
  items: InvoiceView[];
  nextCursor: string | null;
  skipped: BillingPlanSkip[];
}

export interface BillingPlanItem {
  memberId: string;
  displayName: string;
  tierId: string;
  tierName: string;
  amountCents: number;
  listAmountCents: number;
  discount: 'age' | 'pro_rata' | 'both' | null;
}

export interface BillingPlanSkip {
  memberId: string;
  displayName: string;
  reason: SkipReason;
  tierId?: string;
}

export interface BillingPlan {
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  /** Rules whose period type does not match `periodKey` are ignored. */
  rulesUsed: number;
  rulesIgnored: number;
  candidates: number;
  invoiceCount: number;
  totalCents: number;
  skippedCount: number;
  skippedByReason: Record<string, number>;
  /** First 500 of each; the counts above are exact. */
  items: BillingPlanItem[];
  skipped: BillingPlanSkip[];
}

export interface BillingRunView {
  id: string;
  /** DUES = a dues run (default); TAB = the activity tab roll-up. */
  kind?: 'DUES' | 'TAB';
  periodKey: string;
  status: z.infer<typeof billingRunStatusSchema>;
  candidates: number;
  invoicedCount: number;
  skippedCount: number;
  totalCents: number;
  openCents?: number;
  currency: string;
  skipped?: BillingPlanSkip[];
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

// --- Invoices -----------------------------------------------------------------------

export const invoiceStatusSchema = z.enum(['OPEN', 'PARTIALLY_PAID', 'PAID', 'VOID', 'CREDITED']);
export type InvoiceStatusValue = z.infer<typeof invoiceStatusSchema>;

export const invoiceListQuerySchema = paginationSchema.extend({
  status: invoiceStatusSchema.optional(),
  overdue: queryBooleanSchema.optional(),
  memberId: uuidSchema.optional(),
  runId: uuidSchema.optional(),
  /** Invoice number (prefix match). */
  q: z.string().trim().max(40).optional(),
});
export type InvoiceListQuery = z.infer<typeof invoiceListQuerySchema>;

export const invoiceLineInputSchema = z.object({
  description: z.string().trim().min(1).max(300),
  quantity: z.number().int().min(1).max(10_000).default(1),
  unitCents: z.number().int().min(1).max(100_000_00),
});

export const createInvoiceSchema = z.object({
  memberId: uuidSchema,
  lines: z.array(invoiceLineInputSchema).min(1).max(50),
  description: z.string().trim().max(300).optional(),
  issueDate: z.coerce.date().optional(),
  dueAt: z.coerce.date().optional(),
  sendEmail: z.boolean().default(true),
});
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

/** Body of the bulk action `{ kind: "invoice" }` (B2). */
export const bulkInvoiceActionSchema = z.object({
  description: z.string().trim().min(1).max(300),
  amountCents: z.number().int().min(1).max(100_000_00),
  dueAt: z.coerce.date().optional(),
  sendEmail: z.boolean().default(true),
});
export type BulkInvoiceAction = z.infer<typeof bulkInvoiceActionSchema>;

export const voidInvoiceSchema = z.object({ reason: z.string().trim().max(300).optional() });

/** Credit note: the whole invoice (default) or part of it. */
export const creditInvoiceSchema = z.object({
  reason: z.string().trim().max(300).optional(),
  /** Defaults to everything not credited yet. */
  amountCents: z.number().int().min(1).max(100_000_00).optional(),
});
export type CreditInvoiceInput = z.infer<typeof creditInvoiceSchema>;

export const markInvoicePaidSchema = z.object({
  /** Defaults to the remaining amount. */
  amountCents: z.number().int().min(1).max(100_000_00).optional(),
  paidAt: z.coerce.date().optional(),
  method: z.enum(['BANK_TRANSFER', 'CASH', 'MANUAL']).default('BANK_TRANSFER'),
  note: z.string().trim().max(300).optional(),
});
export type MarkInvoicePaidInput = z.infer<typeof markInvoicePaidSchema>;

export const reversePaymentSchema = z.object({ reason: z.string().trim().max(300).optional() });

export const invoiceLineViewSchema = z.object({
  id: uuidSchema,
  position: z.number().int(),
  description: z.string(),
  quantity: z.number().int(),
  unitCents: z.number().int(),
  amountCents: z.number().int(),
});

export const invoiceViewSchema = z.object({
  id: uuidSchema,
  number: z.string(),
  memberId: uuidSchema,
  member: z.object({ id: uuidSchema, displayName: z.string() }).nullable(),
  status: invoiceStatusSchema,
  overdue: z.boolean(),
  issueDate: z.date(),
  dueAt: z.date(),
  currency: z.string(),
  totalCents: z.number().int(),
  paidCents: z.number().int(),
  /** Sum of the credit notes on this invoice. */
  creditedCents: z.number().int(),
  openCents: z.number().int(),
  /** Received beyond what is owed after credit notes: money to refund. */
  overpaidCents: z.number().int(),
  description: z.string().nullable(),
  billingRunId: uuidSchema.nullable(),
  chargeId: uuidSchema.nullable(),
  sentAt: z.date().nullable(),
  paidAt: z.date().nullable(),
  /** Direct debit when the member has an active mandate, else the pay link. */
  collectionMethod: z.enum(['DIRECT_DEBIT', 'PAYMENT_LINK']),
  createdAt: z.date(),
  /** Public pay URL; only for `payments:manage` and the member themself, else null. */
  payUrl: z.string().nullable(),
  /** Requested collection date of the latest direct-debit batch this invoice was in. */
  lastCollectionDate: z.date().nullable(),
  /** The latest direct-debit collection of this invoice was returned, reversed or rejected. */
  collectionFailed: z.boolean(),
  /** Where the invoice came from (its own charge's source): TAB = the activity tab roll-up. */
  source: chargeSourceSchema.nullable().optional(),
});
export type InvoiceView = z.infer<typeof invoiceViewSchema>;

export const invoiceDetailSchema = invoiceViewSchema.extend({
  lines: z.array(invoiceLineViewSchema),
  voidReason: z.string().nullable(),
  creditNotes: z.array(
    z.object({
      id: uuidSchema,
      number: z.string(),
      issueDate: z.date(),
      amountCents: z.number().int(),
      reason: z.string().nullable(),
    }),
  ),
  payments: z.array(
    z.object({
      paymentId: uuidSchema,
      status: z.string(),
      provider: z.string(),
      amountCents: z.number().int(),
      paidAt: z.date().nullable(),
      refundedCents: z.number().int(),
      refunds: z.array(z.object({ status: refundStatusSchema, amountCents: z.number().int() })),
    }),
  ),
  collections: z.array(
    z.object({
      itemId: uuidSchema,
      batchId: uuidSchema,
      status: z.string(),
      sequence: z.string(),
      amountCents: z.number().int(),
    }),
  ),
});
export type InvoiceDetail = z.infer<typeof invoiceDetailSchema>;

// --- Mandates -------------------------------------------------------------------------

export const mandateStatusSchema = z.enum(['ACTIVE', 'REVOKED']);
export const mandateSequenceSchema = z.enum(['FRST', 'RCUR']);
export const mandateSignedViaSchema = z.enum(['APP', 'PAPER', 'IMPORT']);

export const signMandateSchema = z.object({
  iban: ibanSchema,
  accountHolder: z.string().trim().min(1).max(70),
  bic: bicSchema,
  /** The member explicitly agrees to the mandate text. */
  consent: z.literal(true, { errorMap: () => ({ message: 'You must agree to the mandate' }) }),
});
export type SignMandateInput = z.infer<typeof signMandateSchema>;

export const createMandateSchema = z.object({
  memberId: uuidSchema,
  iban: ibanSchema,
  accountHolder: z.string().trim().min(1).max(70),
  bic: bicSchema,
  signedAt: z.coerce.date(),
  signedVia: z.enum(['PAPER', 'IMPORT']).default('PAPER'),
  /** Existing mandate (migration): collect with RCUR instead of FRST. */
  alreadyCollected: z.boolean().default(false),
});
export type CreateMandateInput = z.infer<typeof createMandateSchema>;

export const revokeMandateSchema = z.object({ reason: z.string().trim().max(300).optional() });

export const mandateListQuerySchema = paginationSchema.extend({
  memberId: uuidSchema.optional(),
  status: mandateStatusSchema.optional(),
  sequence: mandateSequenceSchema.optional(),
});
export type MandateListQuery = z.infer<typeof mandateListQuerySchema>;

export const mandateViewSchema = z.object({
  id: uuidSchema,
  memberId: uuidSchema,
  member: z.object({ id: uuidSchema, displayName: z.string() }).nullable(),
  reference: z.string(),
  ibanMasked: z.string(),
  bic: z.string().nullable(),
  accountHolder: z.string(),
  signedAt: z.date(),
  signedVia: mandateSignedViaSchema,
  sequence: mandateSequenceSchema,
  status: mandateStatusSchema,
  revokedAt: z.date().nullable(),
  creditorId: z.string().nullable(),
  createdAt: z.date(),
});
export type MandateView = z.infer<typeof mandateViewSchema>;

export interface SelfMandateView {
  mandate: MandateView | null;
  creditor: { name: string | null; creditorId: string | null; ready: boolean };
  /** The wording shown next to the consent checkbox. */
  consentText: string;
}

// --- Collections (pain.008) ---------------------------------------------------------------

export const collectionStatusSchema = z.enum(['CREATED', 'SUBMITTED', 'PROCESSED', 'CANCELLED']);

export const createCollectionSchema = z.object({
  requestedCollectionDate: z.coerce.date(),
  /** Only invoices due on or before this date (default: the collection date). */
  dueBy: z.coerce.date().optional(),
  /** Restrict to these invoices (default: every eligible one). */
  invoiceIds: z.array(uuidSchema).min(1).max(2000).optional(),
});
export type CreateCollectionInput = z.infer<typeof createCollectionSchema>;

export const collectionListQuerySchema = paginationSchema.extend({
  status: collectionStatusSchema.optional(),
});

export const reverseCollectionItemSchema = z.object({
  reason: z.string().trim().max(300).optional(),
  /** SEPA reason code from the bank, e.g. MD06, AC04. */
  reasonCode: z.string().trim().max(10).optional(),
});

export interface CollectionCandidate {
  invoiceId: string;
  invoiceNumber: string;
  memberId: string;
  displayName: string;
  amountCents: number;
  sequence: 'FRST' | 'RCUR';
  mandateReference: string;
  /** The invoice mail already announced this collection (no separate notice needed). */
  preNotified: boolean;
}

export interface CollectionSkip {
  invoiceId: string;
  invoiceNumber: string;
  memberId: string;
  displayName: string;
  reason:
    | 'no_active_mandate'
    | 'already_in_batch'
    | 'first_collection_pending'
    | 'not_open'
    | 'not_due_yet';
  /** Due date (ISO) of the invoice; set for `not_due_yet` so the UI can suggest a later collection date. */
  dueAt?: string;
}

export interface CollectionPreview {
  requestedCollectionDate: string;
  currency: string;
  itemCount: number;
  totalCents: number;
  frstCount: number;
  rcurCount: number;
  items: CollectionCandidate[];
  skipped: CollectionSkip[];
  /** Why a file cannot be produced, e.g. missing creditor ID. */
  blockers: string[];
  /** Earliest collection date (YYYY-MM-DD) for debtors that still need a pre-notification. */
  earliestDate: string;
  preNotificationDays: number;
  /** Items that will receive a separate pre-notification email on creation. */
  toNotifyCount: number;
}

export interface CollectionBatchView {
  id: string;
  messageId: string;
  status: z.infer<typeof collectionStatusSchema>;
  requestedCollectionDate: Date;
  itemCount: number;
  totalCents: number;
  currency: string;
  frstCount: number;
  rcurCount: number;
  collectedCount: number;
  reversedCount: number;
  submittedAt: Date | null;
  processedAt: Date | null;
  createdAt: Date;
}

export interface CollectionItemView {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  member: { id: string; displayName: string } | null;
  mandateReference: string;
  sequence: 'FRST' | 'RCUR';
  amountCents: number;
  endToEndId: string;
  status: 'PENDING' | 'COLLECTED' | 'REVERSED' | 'REJECTED';
  returnReason: string | null;
  /** When the debtor was pre-notified (own notice or the invoice mail). */
  preNotifiedAt: Date | null;
}

// --- Bank statements (CAMT.053) -----------------------------------------------------------------

export const bankUploadQuerySchema = z.object({
  filename: z.string().trim().min(1).max(255).default('statement.xml'),
});

export const bankLineStatusSchema = z.enum(['MATCHED', 'UNMATCHED', 'IGNORED']);

export const bankLineListQuerySchema = paginationSchema.extend({
  status: bankLineStatusSchema.optional(),
  statementId: uuidSchema.optional(),
});

export const matchBankLineSchema = z.object({ invoiceId: uuidSchema });
export const ignoreBankLineSchema = z.object({
  note: z.string().trim().max(300).optional(),
  /**
   * True: other income or a cost the app knows nothing else about (sponsor, subsidy, own
   * spending), listed in the journal. False (default): already booked another way, such as a
   * Mollie settlement or a transfer between the association's own accounts.
   */
  inJournal: z.boolean().default(false),
});

export interface BankLineView {
  id: string;
  statementId: string;
  direction: 'CREDIT' | 'DEBIT';
  amountCents: number;
  currency: string;
  bookingDate: Date | null;
  counterpartyName: string | null;
  endToEndId: string | null;
  remittance: string | null;
  isReturn: boolean;
  returnReason: string | null;
  status: z.infer<typeof bankLineStatusSchema>;
  matchMethod: string | null;
  matchedInvoice: { id: string; number: string } | null;
  note: string | null;
}

export interface BankUploadResult {
  statementId: string | null;
  /** The identical file was uploaded before; nothing changed. */
  duplicateFile: boolean;
  lines: number;
  newLines: number;
  duplicateLines: number;
  matched: number;
  unmatched: number;
  ignored: number;
  returns: number;
}

// --- Debtors and overview ----------------------------------------------------------------------------

export const debtorBucketSchema = z.enum(['not_due', 'd0_30', 'd31_60', 'd61_90', 'd90_plus']);
export type DebtorBucket = z.infer<typeof debtorBucketSchema>;

export const debtorListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
  /** Only members with an open amount in this bucket. */
  bucket: debtorBucketSchema.optional(),
  /** Only members with something overdue. */
  overdueOnly: queryBooleanSchema.optional(),
  minOpenCents: z.coerce.number().int().min(0).optional(),
  q: z.string().trim().max(100).optional(),
  hasMandate: queryBooleanSchema.optional(),
  sort: z.enum(['openCents', 'oldest', 'name']).default('openCents'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});
export type DebtorListQuery = z.infer<typeof debtorListQuerySchema>;

export interface DebtorRow {
  member: { id: string; displayName: string; email: string };
  openCents: number;
  overdueCents: number;
  invoiceCount: number;
  oldestDueAt: Date;
  maxDaysOverdue: number;
  buckets: Record<DebtorBucket, number>;
  hasMandate: boolean;
  lastReminderAt: Date | null;
}

export interface DebtorList {
  items: DebtorRow[];
  nextCursor: string | null;
  totals: {
    openCents: number;
    overdueCents: number;
    debtors: number;
    buckets: Record<DebtorBucket, number>;
  };
  currency: string;
}

export const financeOverviewQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export interface FinanceOverview {
  currency: string;
  period: { from: Date; to: Date };
  openCents: number;
  openCount: number;
  overdueCents: number;
  overdueCount: number;
  collectedCents: number;
  collectedCount: number;
  upcomingCollectionsCents: number;
  upcomingCollectionsCount: number;
  unmatchedBankLines: number;
  unmatchedBankCents: number;
  openWithoutMandateCount: number;
  directDebitReady: boolean;
}

// --- Public pay link ---------------------------------------------------------------------------------

export const payTokenParamSchema = z.object({ token: z.string().min(16).max(64) });
export const payQuerySchema = z.object({
  format: z.enum(['json', 'redirect']).default('redirect'),
});

export interface PayLinkInfo {
  association: string;
  invoiceNumber: string;
  status: InvoiceStatusValue;
  totalCents: number;
  openCents: number;
  currency: string;
  dueAt: Date;
  description: string | null;
  /** Outcome of the newest online payment attempt, so the return page need not wait for a timeout. */
  lastPaymentStatus: 'PENDING' | 'FAILED' | null;
}
