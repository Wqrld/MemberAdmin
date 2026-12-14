# Public ticketing for non-members

REQUIREMENTS.md, "Additions from the association scan (2026-11-12)", item 2:
concerts, theatre productions, conferences and the open events of international
associations sell tickets to outsiders. This document is the plan written
before the implementation, kept up to date with what was built.

## Scope

Per activity the board defines **ticket types** (for example "Member",
"Non-member", "Student"), each with a price, an optional quota and an optional
sales window. Anyone can buy tickets on the public activity page without an
account: pick a type, a quantity, give a name and an email address, pay by
iDEAL through Mollie. The seats are held while the buyer pays. A paid order
gets a QR ticket by email and a ticket page; the door scans it with the
existing scanner. Signed-in members can buy member-priced types. Tickets count
against the activity capacity together with member signups. Cancelling the
activity (or a board refund) refunds the money. Buyer data is purged after a
retention period.

Optional module `ticketing` (settings, modules page), off by default, requires
`activities` and `onlinePayments`. Routes under `/api/tickets` answer 404
`module_disabled` while it is off.

## Data model

Migration `20261112190000_public_ticketing`. Both tables are tenant-owned with
`tenant_id`, composite tenant foreign keys and the generated RLS policy
(`apply-rls.ts` picks them up automatically).

### `ticket_types`

| column                                     | notes                                                                            |
| ------------------------------------------ | -------------------------------------------------------------------------------- |
| `id`, `tenant_id`, `activity_id`           | FK `(tenant_id, activity_id)` -> activities, cascade                             |
| `name` (80), `description` (300, nullable) | "Non-member", "Student (show your student card)"                                 |
| `price_cents`, `currency`                  | integer minor units; 0 = free ticket (no Mollie)                                 |
| `quota`                                    | nullable = only the activity capacity limits it                                  |
| `taken_count`                              | seats held + sold for this type; changed only under the activity row lock        |
| `members_only`                             | member price: only signed-in members of the association may buy it               |
| `max_per_order`                            | 1..20, default 10; for `members_only` also the per-member limit for the activity |
| `sales_start_at`, `sales_end_at`           | nullable; default window is "published until the activity starts"                |
| `sort_order`, `archived_at`, timestamps    | a type with orders is archived, never deleted                                    |

### `ticket_orders`

One order = one ticket type x quantity = **one QR code** for the whole party,
like a member signup with guests (check-in already works per party with a
headcount correction). A buyer who wants two types places two orders. This
keeps the order, the payment and the refund one-to-one.

| column                                                                | notes                                                                                                                                                                                          |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `tenant_id`, `activity_id`, `ticket_type_id`                    | composite FKs; type is NoAction (archived, not deleted)                                                                                                                                        |
| `member_id`                                                           | nullable; set when a signed-in member bought it (FK NoAction, member erasure nulls nothing: the purge job clears personal data)                                                                |
| `status`                                                              | `PENDING` (seats held, waiting for payment) -> `PAID`; `PENDING` -> `EXPIRED` (hold ran out); `PENDING`/`PAID` -> `CANCELLED` (board refund, activity cancelled, paid too late without a seat) |
| `quantity`, `unit_price_cents`, `total_cents`, `currency`             | price frozen at checkout                                                                                                                                                                       |
| `buyer_name` (120), `buyer_email` (320), `locale`                     | nullable after the purge                                                                                                                                                                       |
| `hold_expires_at`                                                     | `now + 15 min` at checkout                                                                                                                                                                     |
| `paid_at`, `expired_at`, `cancelled_at`, `cancel_reason`, `purged_at` |                                                                                                                                                                                                |
| `checked_in_at`, `arrived_count`, `checked_in_by`, `check_in_method`  | the check-in, same meaning as on `activity_signups`                                                                                                                                            |

`payments.ticket_order_id` (nullable, composite FK) links Mollie payments to
the order, the same way `payments.application_id` links sign-up payments.

### Why no `Charge`

`charges.member_id` is required (a charge is what a _member_ owes, it drives
debtors, reminders and the tab). A ticket buyer is not a member, so the
**order is the receivable**: `total_cents` is what is owed, the `Payment`
rows (provider, status, `refunded_cents`, `Refund` rows) are the money that
moved, and the link is `payments.ticket_order_id` (one order may have several
payment attempts; exactly one can be PAID). Charges, payments and refunds stay
separate tables; the order simply plays the part of the charge. Making
`charges.member_id` nullable would have put anonymous rows into every debtor
and reminder query.

### Capacity

`activities.registered_count` is "seats taken". Ticket holds and sales are
added to it (and removed on expiry/cancel) under the same `SELECT ... FOR
UPDATE` row lock on the activity that `createSignup` takes, so member signups
and ticket sales share one counter and cannot oversell each other. Quotas use
`ticket_types.taken_count`, also only changed under that lock. Seats freed by
an expired hold or a refund go to the member waiting list first
(`promoteFromWaitlist`). Ticket buyers have no waiting list: a type is sold out
when its quota or the activity capacity is reached.

## Flows

### Checkout

1. `GET /api/tickets/activities/:id/offer` lists the types the caller can buy
   (members-only types only for signed-in members) with what is left.
2. `POST /api/tickets/activities/:id/protection` issues the signed form token
   with a proof-of-work challenge (`signup-protection.ts`, form key
   `ticket:<activityId>`; same honeypot, min fill time, PoW and single-use
   claim as the sign-up form).
3. `POST /api/tickets/activities/:id/checkout` `{ticketTypeId, quantity,
buyerName, buyerEmail, locale, proof}`. Rate limited per IP+activity
   (10 per 10 min) and per email address (8 per day, `+tag` folded). One
   transaction: lock activity, expire stale holds of this activity, check
   status / visibility / sales window / quota / capacity / per-member limit,
   create the `PENDING` order, add the seats to both counters.
4. After commit the Mollie payment is created (`redirectUrl =
/tickets/<orderToken>?return=1`, `webhookUrl` the global one, `metadata`
   none, description "<association> - <activity> tickets": no buyer data goes
   to Mollie). Mollie down: the hold is released at once and the buyer gets
   `payment.unavailable` (503).
5. Free types (price 0) skip Mollie: the order is `PAID` in the same
   transaction and the ticket mail is queued.

### The order token

`/tickets/<orderToken>` is both the buyer's ticket page and the QR content.
The token reuses the check-in token scheme (`checkin-token.ts`) with version
byte 2: `2 | tenant | activity | order | mac`, 87 base64url characters, HMAC
key from `ENCRYPTION_KEY`, no personal data. `extractTicketToken` accepts
`/ticket/` and `/tickets/` URLs. The page shows the first name only.

### Payment webhook and races

`handlePaymentNotification` (billing-service) is unchanged up to the status
update; when the payment carries a `ticket_order_id` it calls
`settleTicketPaymentInTx` in the same transaction, which locks the activity row
and then the order:

| order state when PAID arrives                                   | result                                                                                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PENDING`                                                       | `PAID`, ticket mail queued                                                                                                                                                      |
| `EXPIRED` (hold ran out, buyer paid late)                       | if the activity still runs, sales are open-ish (not started) and capacity + quota allow: seats taken again, `PAID`. Otherwise `CANCELLED` (`late_payment_no_seat`) and refunded |
| `CANCELLED` (activity cancelled / board cancelled while paying) | refunded                                                                                                                                                                        |
| `PAID` by another payment (buyer retried and both went through) | the second payment is refunded                                                                                                                                                  |

Refunds run after the commit (`performRefund`, never inside the lock). A
refund Mollie refuses leaves the order with "refund needed" on the admin page
with a retry. FAILED / EXPIRED / CANCELLED payments leave the order `PENDING`
until the hold runs out, so the buyer can retry within the hold
(`POST /api/tickets/orders/:token/pay`, reuses a pending Mollie payment for
10 minutes like the pay link).

Duplicate webhooks are absorbed by the existing `provider_events` dedupe and
by the order status checks (settling a `PAID` order with the same payment is a
no-op).

### Hold expiry

- Lazily: every checkout first expires the stale holds of its activity under
  the lock, so availability never depends on the worker being up.
- Worker job `expire-ticket-holds` every minute: for each `PENDING` order past
  `hold_expires_at`, a Mollie payment that turns out to be PAID is processed as
  a normal webhook (missed webhook); otherwise the order becomes `EXPIRED` and
  its seats are released (and the waiting list promoted). A payment that
  completes after that goes through the "EXPIRED" row of the table above.

### Cancellation and refunds

- **Activity cancelled** (`cancelActivity`): after its transaction,
  `cancelTicketOrdersForActivity` cancels every `PENDING` and `PAID` order,
  queues `ticket.cancelled` (en/nl) to paid buyers and refunds their payments
  through Mollie. Never throws; failures show as "refund needed".
- **Board refund** (`POST /api/tickets/admin/orders/:id/refund`,
  `payments:manage`): cancels a paid order (seats released, waiting list
  promoted), refunds the full amount through Mollie, or with `manual: true`
  only records that the money went back by other means. On an order that is
  already cancelled with money outstanding it retries the refund.
- Refund status (queued, pending, refunded, failed) comes from the existing
  refund sync (webhook + `sync-refunds` poller).

### Check-in

`POST /api/checkin/activities/:id/scan` accepts both token versions. A ticket
token returns a `CheckInResult` with `member: null` and a `ticket` block.
New outcomes `TICKET_NOT_PAID` (amber: hold or expired order) and
`TICKET_CANCELLED` (red: refunded/cancelled). Totals include paid ticket
orders (`expectedPeople`, `arrivedPeople`) plus a `tickets` breakdown. Undo
and headcount correction: `DELETE` / `PATCH
/api/checkin/activities/:id/ticket-orders/:orderId`. Result shape for the
scanner UI:

```jsonc
{
  "outcome": "CHECKED_IN", // or ALREADY_CHECKED_IN, TICKET_NOT_PAID, TICKET_CANCELLED, WRONG_ACTIVITY, ACTIVITY_CANCELLED, INVALID_CODE
  "tone": "success",
  "signupId": null,
  "member": null,
  "ticket": {
    "orderId": "0193...",
    "holderFirstName": "Sanne",
    "ticketTypeName": "Non-member",
    "quantity": 3,
  },
  "expectedCount": 3,
  "arrivedCount": 3,
  "checkedInAt": "2026-11-20T19:02:11.000Z",
  "checkedInByName": "Jan Jansen",
  "method": "QR",
  "payment": { "status": "PAID", "openAmountCents": 0 },
  "otherActivity": null,
  "totals": {
    "expectedPeople": 43,
    "arrivedPeople": 12,
    "checkedInSignups": 9,
    "totalSignups": 30,
    "walkInGuests": 0,
    "tickets": { "orders": 5, "checkedInOrders": 1, "expectedPeople": 13, "arrivedPeople": 3 },
  },
}
```

A scanner that renders `result.member?.displayName ?? result.ticket?.holderFirstName`
and shows `ticket.ticketTypeName x quantity` handles both kinds.

## API

Public (no session needed; a session only unlocks members-only types):

| method | path                                     |                                                           |
| ------ | ---------------------------------------- | --------------------------------------------------------- |
| GET    | `/api/tickets/activities/:id/offer`      | types, prices, left, sales state                          |
| POST   | `/api/tickets/activities/:id/protection` | PoW challenge                                             |
| POST   | `/api/tickets/activities/:id/checkout`   | create order, returns `{orderToken, status, checkoutUrl}` |
| GET    | `/api/tickets/orders/:token`             | the buyer's order (status polling, QR when paid)          |
| POST   | `/api/tickets/orders/:token/pay`         | retry the payment while the hold lasts                    |

Board:

| method         | path                                          | permission                                             |
| -------------- | --------------------------------------------- | ------------------------------------------------------ |
| GET            | `/api/tickets/admin/activities/:id/types`     | `activities:write` or `signups:read`                   |
| POST           | `/api/tickets/admin/activities/:id/types`     | `activities:write`                                     |
| PATCH / DELETE | `/api/tickets/admin/types/:typeId`            | `activities:write` (DELETE archives when orders exist) |
| GET            | `/api/tickets/admin/activities/:id/sales`     | `signups:read` (per type sold/quota, revenue, orders)  |
| GET            | `/api/tickets/admin/activities/:id/sales.csv` | `signups:read`                                         |
| POST           | `/api/tickets/admin/orders/:id/refund`        | `payments:manage`                                      |

No new permission: editing types is editing the activity, seeing who bought
tickets is seeing who comes, giving money back is `payments:manage` like every
other refund.

## Bookkeeping journal

`journal-export.ts` gains two row types: `TICKET_SALE` (+ total, date paid,
reference `T-<order id prefix>`, member = buyer name or "(purged)") and
`TICKET_CANCELLED` (- total, date cancelled, for orders that had been paid).
The ticket payments themselves appear as normal `PAYMENT` rows and their
refunds as `REFUND` rows, with the order reference in `invoice_number` so they
can be matched. Fixed on the way: fully refunded payments (status `REFUNDED`)
used to drop out of the `PAYMENT` rows while their refund stayed in.

## Emails

`ticket.confirmed` (ticket link, type, quantity, amount, .ics attached like
`signup.confirmed`) and `ticket.cancelled` (reason, refund note). en + nl,
editable through the email template overrides. The buyer's language is stored
on the order and passed as the `locale` variable.

## Retention

Worker job `purge-ticket-buyers` (daily 04:30): buyer name and email are
cleared (`purged_at` set) 30 days after the activity ended, and 7 days after
creation for orders that never got paid (`EXPIRED`). The emails queued for the
order (`email_messages` with the order id in the payload) get their address
and payload redacted. Amounts, type, quantity and dates stay for the books
(fiscal retention is 7 years and holds no names). Constants
`TICKET_BUYER_RETENTION_DAYS = 30`, `UNPAID_ORDER_RETENTION_DAYS = 7` in
`ticket-service.ts`.

## UI (en + nl, 390 px first)

- **Ticket types editor** on the activity edit page (`/admin/activities/:id/edit`),
  below the form: add / edit / archive types (name, price, quota, members
  only, max per order, sales window).
- **Checkout** on the public activity page `/activities/:id`: a card with type
  choice, quantity stepper, name and email (prefilled for members), honeypot,
  PoW in a Web Worker, then a full-page redirect to Mollie.
- **Ticket page** `/tickets/:orderToken` (no account): while `PENDING` it
  polls every 2 s (40 s, then a "still waiting" state with retry), shows the
  hold countdown; `PAID` shows the QR code large plus type, quantity, date,
  place; failed / expired / cancelled / refunded have their own states.
  (Member tickets of the other agent live at `/ticket/:token`.)
- **Sales** `/admin/activities/:id/tickets`: sold/quota per type, revenue,
  refunds, orders list with status and refund button, CSV export. Linked from
  the run page header.

## Open questions

- Partial refunds (one of three tickets) are not offered; the board refunds a
  whole order. Mollie supports it, the model could too.
- Student tickets are honour-based ("show your student card at the door"); no
  verification against the student register.
- No waiting list for buyers; freed seats go to the member waiting list first.
- Buyer changes (name, email typo) are not self-service; a typo'd email means
  the buyer has only the ticket page they were redirected to.
- Retention periods are constants, not per-association settings.
- Ticket scans by name (manual search) only search members, not buyers.
- Mollie payment methods are not restricted to iDEAL (Mollie shows what the
  profile has enabled).
