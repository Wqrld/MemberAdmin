# Sign-up forms: sharing and embedding

Admin CRUD: `/api/signup-forms` (`settings:manage`). Public page data: `GET /api/signup-forms/:slug`
(anonymous). Applying: `POST /api/members/signup` with `formSlug` and `consents`
(`[{purpose, given}]`); the form's tier, custom questions and `requiresApproval` override apply,
required consents are enforced, every answered consent is stored with the label text the
applicant saw.

## Mandate and payment on sign-up

- `mandateOnSignup`: `GET /api/signup-forms/:slug` returns `mandate: {creditorName, creditorId, consentText} | null`
  (wording from `mandateConsentText`, locale of the association). It is `null` when the form has no mandate flag or
  billing settings have no creditor ID: the SPA then hides the section, `POST /members/signup` ignores any `mandate`
  body and the admin view shows `creditorReady: false` (the editor warns; `GET /signup-forms` also returns a top-level
  `creditorReady`).
- When `mandate` is present the signup body must carry `mandate: {iban, accountHolder, accepted: true}` (IBAN checked
  with `ibanSchema`), else 422. With approval the IBAN is stored AES-GCM encrypted (+ blind-index hash) on
  `membership_applications` with signature timestamp, creditor ID, the consent text shown and the request IP
  (`mandate_*` columns). On approval `decideApplication` calls `createMandateInTx` (ACTIVE, `signedVia APP`, FRST,
  reference from the `mandate` counter, `signedAt` = signup date, stored IP/text) and the member learns the IBAN; the
  application's IBAN is then wiped. On rejection the IBAN, holder and text are discarded. Without an approval step the
  mandate is created in the signup transaction.
- The member detail `application.mandate` (`signedAt`, `ibanMasked`, `accountHolder`, `creditorId`) is only filled while
  the IBAN is still held, i.e. for a pending application; the approval queue shows it as "mandate signed (IBAN masked)".
- `paymentOnSignup` (`application.paymentRequested`): when the member is activated (approval, or a form without approval)
  and the tier costs money, the first charge is wrapped in an invoice (`createInvoiceInTx`, not emailed on its own) and the
  `member.approved` welcome mail gets `pay_url` (the invoice `/api/pay/<token>`) and `amount_due`. Skipped when the
  applicant signed a mandate (that invoice is collected by direct debit). The pay page needs no Mollie key to render; checkout
  degrades the way it does for every invoice pay link.
- Left: no mandate for forms on a tier without price, no signed-PDF of the authorisation.

## iDEAL at submit (`paymentOnSignup`, no mandate)

- `POST /api/members/signup` answers `checkoutUrl` (Mollie) and `payToken` when the form has `paymentOnSignup`, no mandate
  was signed and the tier costs money; the amount is the tier price, the same as the first invoice at approval. Otherwise
  both are `null` and nothing changes (pay link in the welcome mail). If Mollie is down the sign-up still succeeds with
  `checkoutUrl: null`; the confirmation page offers the retry.
- The payment is a `payments` row with `application_id` (no charge yet). Mollie returns to
  `/join/submitted?status=...&payment=true&t=<payToken>`; that page reads `GET /api/signup-payment/:token`
  (`PENDING|PAID|FAILED`, `closed` when rejected) and retries with `POST /api/signup-payment/:token/retry` (a pending
  checkout younger than 10 minutes is reused). The token is the capability.
- Approval creates the first invoice and allocates the paid payment to it (invoice PAID, membership ACTIVE, no pay link in
  the welcome mail). Forms without an approval step allocate in the webhook. Rejection refunds through the Mollie refunds
  API; when that fails (or the money arrives after the rejection and the refund fails) the payment stays PAID and shows
  as "refund needed" (member detail `application.payment.refundNeeded`, `GET /api/members/application-payments`,
  banner in the approval queue). `POST /api/members/:id/application-payment/refund {manual}` retries the refund or
  records a manual one (`members:approve`).

- Share link: `https://<tenant>.<ROOT_DOMAIN>/join/<slug>` (`shareUrl` in the admin view).
- Embed: `embedSnippet` is an `<iframe src=".../join/<slug>?embed=1">`.
- The SPA host (not the API) serves `/join/:slug`. For embedding it must send, on that route
  only, `Content-Security-Policy: frame-ancestors <frameAncestors>` where `frameAncestors` is
  returned by the public `GET /api/signup-forms/:slug` (`'self'` plus the origins the board
  allowed in `embedAllowedOrigins`) and must NOT send `X-Frame-Options`. Every other SPA route
  keeps `frame-ancestors 'none'`. The form posts to the same origin as the iframe, so no CORS
  change is needed.

## Spam protection

Public sign-up (`POST /api/members/signup`) is protected without any third party or cookie (EU/GDPR; the SPA CSP stays
`'self'`):

1. **Honeypot.** The form has a visually hidden `company_website` input (`aria-hidden`, `tabindex=-1`,
   `autocomplete=off`, not in the accessibility tree). If `protection.website` is filled the API answers a plausible
   `201` with a random `memberId`, stores nothing and counts it.
2. **Signed form token.** `POST /api/signup-forms/protection {formSlug?}` (60/h per IP) is called when the form is shown
   and returns `{token, salt, challenge, maxNumber, issuedAt, minFillMs}`. The token is
   `base64url(json{tenant, form, iat, salt, challenge}).HMAC-SHA256` with a key derived from `ENCRYPTION_KEY`
   (`signup-protection-v1`). Submissions younger than 3 s (`signup.too_fast`) or older than 24 h
   (`signup.token_expired`), or with a forged/other-form/other-tenant token (`signup.token_invalid`), get a 400 with a
   friendly message; the SPA shows it (en/nl) and fetches a fresh token. The SPA itself waits until the token is 3 s old
   before sending, so fast typists never see `too_fast`.
3. **Proof of work (ALTCHA style).** The challenge is `sha256(salt + n)` for a random `n` in 5k..60k; the browser finds
   `n` in a module Web Worker (`features/join/pow.worker.ts`, bundled and served from `'self'`, so `script-src 'self'`
   is enough; pure-JS SHA-256, no `crypto.subtle`/eval; falls back to time-sliced main-thread solving). That is about
   30k hashes on average: tens of ms on a desktop, well under a second on a mid-range phone, started when the form
   loads. The token's salt is single use (`signup-pow:<tenant>:<salt>` in Redis, 25 h); the claim is released when the
   submission fails with a 4xx (typo, email taken) so a human can resubmit with the same token. `signup.pow_invalid` /
   `signup.token_replayed` otherwise.
4. **Limits.** Per IP and tenant 10/h (as before) and per IP and form 6/h (`rateLimit`, 429); per email address 5
   attempts/day (`+tag` aliases count as one address) and at most 3 waiting applications per address
   (`signup.too_many_pending`, 409).

Every dropped submission (honeypot, token, proof, replay, per-email limits) increments
`signup_forms.blocked_count` / `last_blocked_at` and is logged (`signup blocked`, with `reason`). The admin view
(`GET /signup-forms`) returns `blockedCount` and `lastBlockedAt`; the form list and editor show them. Requests dropped by
the IP rate limit are not counted. Submissions without `formSlug` (generic `/join`) are protected but not counted.

**Approval queue clean-up.** `POST /api/members/applications/dismiss {ids (<= 200), action: REJECT | DELETE}`
(`members:approve`; `DELETE` also needs `members:delete`) rejects pending applications without emailing anyone
(`decisionReason: Spam`, mandate IBAN wiped, iDEAL payments refunded) and, for `DELETE`, moves them to the member trash.
Non-pending ids are skipped (`{dismissed, skipped}`). The queue has checkboxes, "select all" and a "Remove as spam"
dialog.

Operations notes: clients that POST to `/api/members/signup` directly (scripts, tests) must fetch a challenge first,
wait 3 s and solve it; the public API (API keys) does not go through this path. Not done: IP reputation lists, per-form
global flood caps (they would let bots lock real applicants out), CAPTCHA fallback.
