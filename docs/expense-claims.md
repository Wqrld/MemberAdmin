# Expense claims (declaraties): plan

Status: built (2026-12-10). Backend, member and treasurer UI, receipt pre-fill,
and the Playwright spec `apps/web/e2e/expenses.spec.ts` are in place.

Changes from the plan below, made during the build:

- Internal routes are not in OpenAPI, because it only covers the public `/v1` API.
- Receipts are served via 1-hour signed URLs in the claim detail.
- Reject is only allowed from SUBMITTED. A returned claim can only be withdrawn by the member.
- Payout matching also accepts CREATED batches, because a bank booking proves the file was sent.
- The batch/request schemas live in `contracts/src/payouts.ts`. The claim detail carries `payout` (latest batch transfer) and `history`, built from the audit entries every status change writes on the claim (`expense_claim.*`, including `payout_started`, `paid`, `payout_returned` and `payout_cancelled` from the payout flow); members see "the treasurer" instead of manager names.
- The `expenses` module requires `invoicing`, because billing settings (the
  association IBAN) and the journal export both live under that module.
- Billing settings can now be edited with `payments:manage` as well as
  `settings:manage`, so a treasurer can enter the association IBAN. This also
  helps SEPA collections.
- The CSP allows `'wasm-unsafe-eval'` so Tesseract.js can compile WebAssembly,
  which permits WebAssembly compilation only, not JavaScript eval. OCR assets are
  self-hosted under `/assets/ocr/` and loaded on the first receipt photo.

Decisions made with the product owner on 2026-12-10:

| Decision                                    | Choice                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Payout                                      | pain.001 credit-transfer batch file **and** "mark paid manually" for single claims                     |
| Approval                                    | One approver with `expenses:manage`; a submitter can never approve their own claim                     |
| Offsetting against open invoices or the tab | No. Claims are always paid out (may come later)                                                        |
| Bookkeeping structure                       | Association-defined cost categories (optional ledger code); optional link to a committee or activity   |
| Out of scope for v1                         | Committee budgets, mileage lines, multi-step / four-eyes approval, offsetting, public API and webhooks |

## User flows

**Member** (phone first): _Declaraties_ → _Nieuwe declaratie_. Add one or more
lines, each with a purchase date, description, amount, category and a receipt
(photo or PDF). Optionally link the claim to a committee the member belongs to,
or to an activity. Check the payout account: it defaults to the profile IBAN,
and if there is none, the member enters one and can save it to their profile.
Submit. The member sees the status and can withdraw the claim while it waits.
If the treasurer sends it back, they edit it and resubmit.

**Treasurer**: _Financiën → Declaraties_ shows a queue of submitted claims.
Each claim shows its receipts inline, and the treasurer can **approve**,
**reject** (reason required, final) or **send back** (reason required, member
can edit). Approved claims are paid by either:

- **Payout batch**: select approved claims → choose an execution date →
  download the pain.001 → upload it to the bank → _mark as sent_. A CAMT.053
  import later confirms each transfer, or the treasurer can mark the batch as
  processed.
- **Mark paid** on a single claim, after paying it from the bank app (date required).

## Status model

```
SUBMITTED ──approve──▶ APPROVED ──in batch──▶ PAYING ──CAMT / processed──▶ PAID
    │ ▲                    │  ▲                  │
    │ └─resubmit─ RETURNED │  └──batch cancelled / transfer returned
    │                      └──mark paid (manual)──────────────────────────▶ PAID
    ├──reject──▶ REJECTED (final)
    └──withdraw──▶ WITHDRAWN (final, member only)
```

Edits are allowed only in SUBMITTED (by the member) and RETURNED. Approval
freezes the lines, total and payout IBAN.

## Data model (`schema.prisma`, new section after bank reconciliation)

- `enum ExpenseClaimStatus { SUBMITTED RETURNED APPROVED REJECTED WITHDRAWN PAYING PAID }`
- `enum PayoutBatchStatus { CREATED SUBMITTED PROCESSED CANCELLED }` (mirrors `CollectionBatchStatus`)
- `enum PayoutItemStatus { PENDING PAID RETURNED }`
- `FilePurpose` gains `RECEIPT`: private, PDF or raster image, 10 MB cap, and members may upload one.
- **ExpenseCategory**: `tenantId, name, ledgerCode?, position, archivedAt?`. Seeded with
  a few defaults (Boodschappen, Materiaal, Reiskosten, Overig).
- **ExpenseClaim**: `tenantId, number` ("D2026-0012", gapless via `BillingCounter`
  key `expense:<year>`), `memberId, status, description, committeeId?, activityId?,
totalCents, currency, payoutIbanEncrypted, payoutIbanHash, payoutAccountHolder,
submittedAt, decidedAt?, decidedById?, decisionReason?, paidAt?, paidVia?
('BATCH'|'MANUAL'), createdAt, updatedAt`. Indexes on `(tenantId, status)` and `(tenantId, memberId)`.
- **ExpenseClaimLine**: `claimId, position, spentOn (date), description, categoryId,
amountCents (> 0), receiptFileId`.
- **PayoutBatch**: `messageId` (unique per tenant), `status, requestedExecutionDate,
itemCount, totalCents, debtor Json` (a snapshot of the association's account from
  `BillingSettings`, so re-downloads are byte-identical), `createdById, submittedAt,
processedAt`.
- **PayoutItem**: `batchId, claimId, amountCents, endToEndId, creditorName,
creditorIbanEncrypted, remittance` ("Declaratie D2026-0012"), `status, returnReason?`.

All tables are tenant-scoped with composite `(tenantId, id)` keys and RLS, like
the rest of the schema.

## Permissions & module

- New permissions: `expenses:submit` (own claims) and `expenses:manage` (see all,
  approve/reject/return, payouts, categories). The seeded roles get them as
  follows: `member` → submit; `treasurer` and `board` → submit + manage.
- The service layer checks that the approver is not the submitter, for
  `SYSTEM`/platform actors too.
- New module `expenses` (group `finance`, `requires: []`, `defaultOn: false`).
  pain.001 needs only the association IBAN/BIC in `BillingSettings` (the
  `sepa` module is not required). Without them, batches are refused with a
  link to billing settings, and manual payout still works.

## Backend work

1. **Contracts** (`packages/contracts/src/expenses.ts`): zod schemas for claim
   create/update, list queries, decisions, categories, batch preview/create, and view types.
2. **`finance/pain001.ts`**: a builder for `pain.001.001.03` (the version all
   Dutch banks accept), reusing `sepa-text.ts`. Add its XSD to `finance/xsd/`
   and validate against it in tests, like pain.008.
3. **`services/expense-service.ts`**: create/update/withdraw/resubmit (member),
   list/get (own or manage), approve/reject/return/markPaid, and categories CRUD.
   Everything is audited, and the IBAN is encrypted via `iban-store`.
4. **`services/payout-service.ts`**: preview/create/list/get/download/submit/
   processed/cancel, modelled on `collection-service.ts`. Cancelling moves
   claims back to APPROVED.
5. **Bank matching** (`bank-service.ts`): DEBIT lines are currently `IGNORED`.
   Instead, match by `endToEndId` → PayoutItem, or by batch reference + total
   for a batch-level debit, and set item and claim to PAID. A returned credit
   transfer sets the item to RETURNED and the claim to APPROVED, with a note.
   Lines that don't match stay IGNORED as before.
6. **Journal export**: new row types `EXPENSE` (one per line, on approval date,
   −amount, with category) and `EXPENSE_PAYOUT` (on paid date). Append the
   `category` and `ledger_code` columns at the end, so existing imports keep working.
7. **Notifications/email**: the member is emailed on approve, reject, return and
   paid (new default templates in `email/defaults.ts`). Treasurers get an
   attention item ("N declaraties wachten") via `attention-service`, not email.
8. **Full export** includes claims, lines and receipts metadata.
9. **Routes** (`apps/api/src/modules/expenses.routes.ts`; everything under `/expenses`
   is guarded by the `expenses` module via `MODULE_ROUTES`):
   - Member: `GET/POST /expenses/claims/me`, `GET/PATCH /expenses/claims/:id`,
     `POST /expenses/claims/:id/{withdraw,resubmit}`
   - Manage: `GET /expenses/claims` (filters: status, member, committee, category, date),
     `POST /expenses/claims/:id/{approve,reject,return,mark-paid}`
   - Categories: `GET /expenses/categories` (submitters too), `POST/PATCH /expenses/categories[/:id]`
   - Payouts (`expenses-payouts.routes.ts`): `POST /expenses/payouts/preview`,
     `GET/POST /expenses/payouts`, `GET /expenses/payouts/:id`, `GET /expenses/payouts/:id/xml`,
     `POST /expenses/payouts/:id/{submit,processed,cancel}`
   - Receipts go through the existing `/files` upload with purpose `RECEIPT`.
     Download is allowed for the uploader and for `expenses:manage`.
   - OpenAPI regenerated.

## Frontend work

- `features/expenses` (member): list page, new/edit form (mobile camera capture
  for receipts, line repeater, totals, IBAN check), and a detail page with a status timeline.
- `features/admin-finance`: _Declaraties_ page (queue + filters, detail drawer
  with receipt viewer, decision dialogs), _Uitbetalingen_ page (batches, like
  collections-page), and a categories section in billing settings.
- **Receipt pre-fill (optional, after the basic form works).** When a receipt
  is added, read the amount and date in the browser and pre-fill empty fields,
  marked "read from receipt — check". The member's input is always what gets
  submitted, and a failed read just leaves the fields empty.
  - Photos: Tesseract.js (nld+eng), lazy-loaded only on first receipt photo,
    in a web worker with progress shown. Worker, WASM core and traineddata are
    self-hosted, never fetched from the default CDN.
  - PDFs: extract the text layer with pdf.js (no OCR); fall back to nothing
    if there is no text layer.
  - One pure parser for both (`parseReceiptText`): Dutch/English total keywords
    (totaal, te betalen, total, pin), comma decimals, the largest plausible
    total over subtotal/VAT/change lines, and dates in dd-mm-yyyy and similar
    formats, never in the future. Unit-tested against sample receipt texts.
  - The receipt is uploaded either way; doing OCR in the browser just avoids
    server load and third-party OCR services.
- Navigation entries gated on permission + module. Copy in `nl.json` and `en.json`.

## Tests

- Pure: pain.001 XSD validation, remittance/IDs within the SEPA character set,
  status transition table.
- Integration: the full flow (submit → approve → batch → CAMT debit match → PAID),
  manual payout, self-approval refused, tenant isolation/RLS, receipt access
  control, batch cancel, transfer return, and journal rows.
- Playwright: a member submits on a 390 px viewport, and the treasurer approves
  and downloads a batch.

## Build order

1. Schema + migration, contracts, permissions/module, `RECEIPT` purpose
2. expense-service + member/admin routes + tests
3. pain001 builder + payout-service + routes + tests
4. CAMT debit matching + journal export
5. Member UI, then admin UI, then emails/attention item
6. Playwright, docs (`mvp-progress.md`, `REQUIREMENTS.md` entry)

## Open points (can be decided during the build)

- Retention: claims and receipts are fiscal records (7 years in NL), but
  `Member` deletes cascade, the same as invoices do today. Should claims follow
  whatever invoices end up doing?
- Should one receipt be shareable across several lines (e.g. one supermarket receipt, two categories)?
  Default: no, one receipt per line, and the same file can be attached twice.
