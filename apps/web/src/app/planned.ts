/**
 * What belongs on every navigation destination that no feature has built yet.
 * `app/routes.tsx` turns the entries whose path is not claimed by a feature
 * into placeholder pages; a feature that ships a route simply stops appearing
 * here (the entry can then be deleted, but nothing breaks if it lingers).
 * Gap numbers refer to `docs/frontend-open-questions.md`.
 */
import type { RoutePath } from "@/app/navigation"

export interface Planned {
  title: string
  phase: string
  description: string
  contents: string[]
}

export const PLANNED: Partial<Record<RoutePath, Planned>> = {
  // --- Member self-service -------------------------------------------------
  "/agenda": {
    title: "Agenda",
    phase: "MVP",
    description: "Everything you can see, as a list or a month.",
    contents: [
      "List and month views over GET /api/activities, filtered by date, category and 'only mine'",
      "Sign up and cancel inline from a row, without opening the detail page",
      "Restricted activities appear only for members whose groups, committees or roles qualify",
    ],
  },
  "/payments": {
    title: "Payments",
    phase: "MVP · history in Phase 2",
    description: "Your invoices, and how they get paid.",
    contents: [
      "Open invoices with number, amount, due date, PDF and an overdue marker — gap #32",
      "Shows whether each invoice will be collected by direct debit, and links to your mandate",
      "Pay with iDEAL via Mollie arrives after direct debit — gap #35",
      "Full payment history needs GET /api/billing/payments — gap #2",
    ],
  },
  "/committees": {
    title: "Committees",
    phase: "MVP",
    description: "Who does what in the association.",
    contents: [
      "Directory of committees with description and contact address",
      "Detail view listing members, their committee role, and since when",
    ],
  },
  "/profile": {
    title: "Your details",
    phase: "MVP",
    description: "The fields you may change about yourself.",
    contents: [
      "Identity, contact, address, student number, emergency contact, photo consent",
      "IBAN and account holder, so the board never has to ask — gap #21",
      "Validated with memberSelfEditableSchema from packages/contracts — the same schema the API enforces",
      "Custom fields marked member-editable need gap #5 before they can render",
    ],
  },
  "/profile/consent": {
    title: "Consent",
    phase: "MVP",
    description: "What you agreed to, and when.",
    contents: [
      "Every consent you gave, with the date and the form you gave it on",
      "Withdraw any of them; newsletter consent is the same setting as on email preferences",
      "Needs consent records — gap #29",
    ],
  },
  "/profile/mandate": {
    title: "Direct debit",
    phase: "MVP",
    description: "Let the association collect your dues automatically.",
    contents: [
      "Sign a SEPA mandate online: IBAN, account holder, and the association's creditor ID",
      "See your active mandate and revoke it",
      "Needs own-bank SEPA direct debit — gap #33",
    ],
  },
  "/profile/resign": {
    title: "Resign membership",
    phase: "MVP",
    description: "End your membership on a date you choose.",
    contents: [
      "Pick an end date and optionally give a reason; the board confirms the request",
      "Open invoices are shown here, because resigning does not cancel them",
      "Needs resignation requests — gap #30",
    ],
  },
  "/profile/calendar": {
    title: "Calendar subscription",
    phase: "Phase 2",
    description: "Your activities in your own calendar app.",
    contents: [
      "Generate a personal ICS feed URL, shown once with copy-to-clipboard",
      "Per-client instructions for Google, Apple and Outlook",
      "Listing and revoking feeds needs a route — gap #12",
    ],
  },
  "/profile/notifications": {
    title: "Email preferences",
    phase: "Phase 2",
    description: "Which reminders reach you.",
    contents: [
      "Four switches: newsletters, activity reminders, payment reminders, waitlist alerts",
      "Saved optimistically against PUT /api/me/notifications",
    ],
  },

  // --- Manage --------------------------------------------------------------
  "/admin": {
    title: "Admin overview",
    phase: "MVP",
    description: "What needs the board today.",
    contents: [
      "Permission-filtered cards: applications waiting, open dues, unmatched bank lines, unpublished activities",
      "Each card is a link into the list it summarises",
      "Cards you lack permission for are absent, not greyed out",
    ],
  },
  "/admin/members": {
    title: "Members",
    phase: "MVP",
    description: "The membership register.",
    contents: [
      "Data table with search, status, group, committee and overdue filters",
      "Saved filters, whose format is also the public API's filter= language — gaps #23, #46",
      "Bulk actions on a selection or a filter: change status, add to group, email, invoice, export — gap #24",
      "Cursor pagination — the API has no total count, so no numbered pages",
      "Card list instead of a table below md",
    ],
  },
  "/admin/members/approvals": {
    title: "Applications",
    phase: "MVP",
    description: "Review people who want to join.",
    contents: [
      "One applicant at a time with motivation, requested membership type and verification result",
      "Approve (optionally setting the type) or reject with a reason, keyboard-driven",
      "Approval sends the welcome email and opens portal access",
      "Designed to work on a phone — this is an 'on the tram after a meeting' task",
    ],
  },
  "/admin/members/import": {
    title: "Import members",
    phase: "MVP",
    description: "Bring your spreadsheet, or your old system, with you.",
    contents: [
      "Upload CSV or Excel, or a Congressus or Conscribo export that pre-fills the mapping",
      "Map columns to fields, then a dry run validates IBAN, postcode, email and duplicates",
      "Fix or skip rows; nothing is written until you commit",
      "Needs the importer and admin-side member creation — gaps #20, #17",
    ],
  },
  "/admin/members/trash": {
    title: "Trash",
    phase: "MVP",
    description: "Deleted members, restorable.",
    contents: [
      "Who was deleted, by whom and when, with a restore action",
      "Separate from anonymisation, which is permanent and cannot be undone",
      "Needs soft delete with restore — gap #26",
    ],
  },
  "/admin/activities": {
    title: "Activities",
    phase: "MVP",
    description: "Plan, publish and run activities.",
    contents: [
      "All activities including drafts, as a table or a month calendar",
      "Create single activities, or a recurring series from an RRULE (Phase 2)",
      "The 'run an activity' page is mobile-first: participants, attendance, publish, cancel",
    ],
  },
  "/admin/campaigns": {
    title: "Campaigns",
    phase: "MVP · WYSIWYG in Phase 4",
    description: "Announcements and newsletters.",
    contents: [
      "Audience from a saved filter or a hand-picked selection — gap #37",
      "Placeholders like {{first_name}} and {{open_amount}}, previewed per recipient — gap #38",
      "Recipient count respects consent; delivered, bounced and unsubscribed counts after sending — gap #40",
      "Reopening a saved draft needs GET /api/campaigns/:id — gap #6",
    ],
  },

  // --- Finance -------------------------------------------------------------
  "/admin/finance": {
    title: "Finance",
    phase: "MVP",
    description: "Where the money stands.",
    contents: [
      "Outstanding, collected this period, next direct debit batch, unmatched bank lines",
      "Shortcuts to start a billing run, record a manual payment, upload a bank statement",
      "Totals need tenant-wide charge and payment listing — gaps #1, #2",
    ],
  },
  "/admin/finance/debtors": {
    title: "Debtors",
    phase: "MVP",
    description: "Who owes what, and for how long.",
    contents: [
      "Open amount per member with ageing buckets: 0–30, 31–60, 60+ days",
      "Last reminder sent, and a bulk 'send reminder'",
      "Needs charge listing and an ageing aggregate — gaps #1, #2, #36",
    ],
  },
  "/admin/finance/invoices": {
    title: "Invoices",
    phase: "MVP",
    description: "Every invoice the association sent.",
    contents: [
      "Number, member, amount, status and collection method, with the PDF",
      "Manual 'mark as paid' for bank transfers and cash",
      "Needs numbered invoices with PDFs — gaps #1, #32",
    ],
  },
  "/admin/finance/runs": {
    title: "Billing runs",
    phase: "MVP",
    description: "Bill a period's dues in one go.",
    contents: [
      "Preview who will be billed, who is skipped because they already were, and the total",
      "Executing creates and sends the invoices; running twice never bills anyone twice",
      "Needs dues rules and billing runs — gaps #31, #32",
    ],
  },
  "/admin/finance/dues": {
    title: "Dues rules",
    phase: "MVP",
    description: "What each membership type pays, per period.",
    contents: [
      "Amount and period per membership type, with age-based discounts",
      "A worked example under each rule, e.g. what a 17-year-old pays on 1 September",
      "Needs dues rules — gap #31",
    ],
  },
  "/admin/finance/tiers": {
    title: "Membership types",
    phase: "MVP",
    description: "The kinds of membership, and who may pick them.",
    contents: [
      "Name, price, billing interval, self-serve, approval and student-verification flags",
      "Each type gets its own sign-up form and dues rule",
      "Drag to reorder writes the position field; deleting archives rather than removes",
    ],
  },
  "/admin/finance/mandates": {
    title: "Mandates",
    phase: "MVP",
    description: "Who has authorised direct debit.",
    contents: [
      "Every mandate with status, signing date and sequence type (first or recurring)",
      "Members with open dues and no mandate yet, with a 'request mandate' email",
      "Needs own-bank SEPA mandates — gap #33",
    ],
  },
  "/admin/finance/collections": {
    title: "Direct debit",
    phase: "MVP",
    description: "Collect dues through your own bank.",
    contents: [
      "Build a batch from open invoices with a valid mandate, review it, download the pain.008 file",
      "Batch status and reversals (storno) tracked per batch",
      "Ships before Mollie: direct debit is the primary way dues are collected — gap #33",
    ],
  },
  "/admin/finance/bank": {
    title: "Bank statements",
    phase: "MVP",
    description: "Upload the statement; payments match themselves.",
    contents: [
      "Upload a CAMT.053 file; matched lines settle invoices automatically",
      "Unmatched lines wait in a queue: pick the invoice, or mark the line unrelated",
      "Needs CAMT.053 import and matching — gap #34",
    ],
  },

  // --- Association ---------------------------------------------------------
  "/admin/committees": {
    title: "Committees",
    phase: "MVP",
    description: "Create committees and manage their members.",
    contents: [
      "CRUD with an include-archived toggle",
      "Add and remove members with a committee role and start and end dates",
    ],
  },
  "/admin/groups": {
    title: "Groups & tags",
    phase: "MVP",
    description: "How you slice the membership.",
    contents: [
      "Name, kind (group or tag) and colour, which becomes the badge in the member table",
      "Membership with start and end dates — gap #27",
      "Groups feed activity audiences, campaign targeting and saved filters",
    ],
  },
  "/admin/roles": {
    title: "Roles",
    phase: "MVP",
    description: "The permission matrix.",
    contents: [
      "Presets for admin, treasurer and read-only, plus custom roles",
      "All permissions grouped by domain, each explained in one line",
      "System roles show their permissions but cannot be deleted",
    ],
  },
  "/admin/settings/board": {
    title: "Board & handover",
    phase: "MVP",
    description: "Hand the association to the next board cleanly.",
    contents: [
      "Current board members and their roles, and pending invites",
      "Handover: invite the new board, pick a date, and the old board's access ends on it",
      "Needs invites and a handover flow — gap #41",
    ],
  },

  // --- Platform ------------------------------------------------------------
  "/admin/settings": {
    title: "Settings",
    phase: "MVP",
    description:
      "Name, contact, timezone, creditor ID and whether signups need approval.",
    contents: [
      "Branding lives on its own page: colours, logo, banner and welcome text",
      "SEPA creditor ID (incassant-ID) for direct debit — gap #33",
      "Prefilling legalName and contactEmail needs gap #13",
    ],
  },
  "/admin/settings/signup-forms": {
    title: "Sign-up forms",
    phase: "MVP",
    description: "One form per membership type, on your own website too.",
    contents: [
      "Custom questions, consent checkboxes, and an optional payment step: mandate first, iDEAL later",
      "A shareable link and a copy-able embed snippet, with a live preview",
      "Needs sign-up forms and consent records — gaps #28, #29",
    ],
  },
  "/admin/settings/email-templates": {
    title: "System emails",
    phase: "MVP",
    description: "The emails the system sends on your behalf.",
    contents: [
      "Welcome, invoice, reminder, mandate confirmation and more, in English and Dutch",
      "The placeholders each one supports, and a preview against a real member",
      "Needs editable templates and placeholders — gaps #38, #39",
    ],
  },
  "/admin/settings/api-keys": {
    title: "API keys",
    phase: "MVP",
    description: "Keys for the public /api/v1 surface.",
    contents: [
      "Each key is tied to a role, optionally limited to certain membership types — gap #50",
      "Pinned to an API version so scripts keep working as the schema evolves — gap #49",
      "The raw key is shown exactly once, behind a copy button",
    ],
  },
  "/admin/settings/webhooks": {
    title: "Webhooks",
    phase: "MVP",
    description: "Signed domain events for third parties.",
    contents: [
      "Endpoint URLs with a multi-select over event types and an active toggle",
      "Health signals (failure streak, disabled) shown as a badge, not buried in a column",
      "Delivery log with payload and response per attempt — gap #51",
    ],
  },
  "/admin/exports": {
    title: "Exports",
    phase: "MVP",
    description: "Everything you have, whenever you want it.",
    contents: [
      "Job list with status, row count and a signed download link once complete",
      "Full export of every entity as CSV or Excel — gap #42",
      "Permission mismatch to resolve first: creating gates per kind, listing needs members:export (gap #16)",
    ],
  },
  "/admin/settings/data": {
    title: "Your data",
    phase: "MVP",
    description: "Where your data lives, and the agreement that covers it.",
    contents: [
      "Hosted in the EU (NL), backed up daily",
      "Full export of everything, one click — gap #42",
      "Read and sign the processing agreement (verwerkersovereenkomst), download the signed copy — gap #43",
    ],
  },
  "/admin/audit": {
    title: "Audit log",
    phase: "MVP",
    description: "What changed, and who did it.",
    contents: [
      "Filters for action, entity, actor and date range; newest first",
      "Expanding a row shows a before/after field diff, not raw JSON",
    ],
  },
}

