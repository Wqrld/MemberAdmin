# Email, board and trust (B4)

## Merge variables and templates

- Syntax: `{{first_name}}`, `{{#if open_amount}}...{{else}}...{{/if}}` (nesting allowed). Values are
  HTML-escaped in bodies; unknown names render empty. camelCase payload keys are reachable in snake_case.
- Campaign variables: `GET /api/campaigns/variables` (also `/api/email/variables`): `first_name last_name full_name
  email association_name open_amount open_invoice_count portal_url unsubscribe_url`. `open_amount` = unpaid part of
  the member's open charges (blank when nothing is open). Preview (`POST /api/campaigns/preview`) returns
  `unknownVariables`, `excluded` and `rendered` for one member (`memberId`, default first recipient).
- System emails (`packages/core/src/email/defaults.ts`): 14 templates, en + nl. Override per association and language:
  `GET /api/settings/email-templates[/:key]`, `PUT /:key {locale, subject, heading?, bodyHtml}`,
  `DELETE /:key[?locale=]`, `POST /:key/preview`. Only the template's own variables are accepted; script/event
  handlers are rejected. Language: member locale, else mail payload locale, else association locale.
- Audience: `memberIds` > otherwise `statuses/groupIds/committeeIds` AND `filter` AND `savedFilterId` (resolved at send time).

## Deliverability

- Every campaign mail carries `List-Unsubscribe: <url>` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` and a footer link.
  The URL is `/api/email/unsubscribe/<token>`; token = HMAC-signed `{tenant, email, messageId}`, no expiry.
  `GET` = confirmation page (JSON with `Accept: application/json`), `POST` = unsubscribe (idempotent, RFC 8058).
  Effect: suppression row `UNSUBSCRIBED` + newsletter consent withdrawn. Opting back in (profile) lifts it.
- Campaign sends skip members without newsletter consent and suppressed addresses (`/api/email/suppressions`, any
  reason); counts are returned as `excluded`. The worker re-checks suppression at send time. Transactional mail is exempt.
- Bounce/complaint webhook: `POST /webhooks/email-events` (not under `/api`), header `X-Webhook-Secret: $EMAIL_WEBHOOK_SECRET`
  (or `Authorization: Bearer`); 404 when the env var is unset. Body:
  `{"events":[{"type":"delivered|bounce|complaint","providerMessageId":"...","tenantSlug":"...","email":"...","permanent":true,"reason":"...","occurredAt":"..."}]}`
  (identify by `providerMessageId`, or `tenantSlug`+`email`). Hard bounce -> message `BOUNCED` + suppression `BOUNCED`;
  complaint -> `COMPLAINED`, suppression, newsletter consent withdrawn; soft bounce only marks the message.
- Scheduled campaigns are sent by the `send-campaigns` maintenance job (every minute, compare-and-set on status).

## Campaigns V1 (2026-11-12)

- **Editor**: Tiptap in `apps/web/src/features/admin-email/components/campaign-editor.tsx`. Headings (h2/h3), bold/italic/underline,
  lists, quotes, links, dividers, **buttons** (`<a data-type="button">`), **images** (public `EMAIL_ATTACHMENT` uploads) and
  merge-variable chips (`<span data-variable>`). Links/buttons may point at `https:`, `mailto:` or one variable (`{{portal_url}}`).
- **Sanitising**: `packages/core/src/email/campaign-html.ts`. `sanitizeCampaignHtml` (allowlist = the editor's vocabulary) runs on
  save and again at render, after merging, so neither the author nor a merge value can inject markup. `emailizeCampaignHtml` inlines
  styles, absolutises `/api/files/public/...` URLs, renders buttons as tables (Outlook) and caps images at 504 px. Campaigns use
  their own branded layout (logo from branding, colour bar, "why you get this" + unsubscribe footer); text part is derived.
- **Send lifecycle**: `DRAFT/SCHEDULED/FAILED -> SENDING -> SENT`. SENT (and `completedAt`) only once no message is `QUEUED`
  (worker after each message, plus the minute sweep, which also re-queues messages stuck > 15 min). A failed attempt keeps the
  message `QUEUED` while BullMQ retries remain; the last attempt marks it `FAILED`. New message status `SKIPPED` (`error` =
  `suppressed` | `no_newsletter_consent` | `member_removed`), checked by the worker at send time.
- **Throughput**: campaign jobs are enqueued in bulk with `priority: 10` (transactional mail goes first) and job id
  `campaign-msg-<messageId>`; the email worker has a global limiter `EMAIL_RATE_PER_SECOND` (default 10).
- **Reply-To**: `email_campaigns.reply_to`, else the association's `contactEmail`. **Attachments**: private `EMAIL_ATTACHMENT`
  files, max 10 and 7 MB together; read from storage per message. Uploading `EMAIL_ATTACHMENT` needs `communications:send`;
  public ones must be raster images.
- **Routes** (all `communications:send`): `GET /api/campaigns/variables` now returns `{items, defaultReplyTo, maxAttachmentBytes}`;
  `DELETE /:id` (never-sent only; removes attachments no other campaign uses), `POST /:id/duplicate`, `POST /:id/unschedule`,
  `POST /:id/test {emails?}` (default: yourself; up to 5 member addresses; 30/h per association; `[Test]` subject, no
  List-Unsubscribe, not counted in stats), `GET /:id/messages?status=&q=` (delivery log). Sending or scheduling an empty campaign
  is refused (`validation_failed`).
- **UI**: two-column composer with autosave (2 s; needs a subject), live preview (phone/desktop), attachments, Reply-To,
  test send, schedule/unschedule, duplicate/delete; sent campaigns show progress, stats and a searchable delivery log.
- Migration `20261112180000_campaign_v1`. Tests: `packages/core/tests/campaign-html.test.ts`,
  `apps/worker/tests/campaign-send.integration.test.ts`.
- Still open: a provider-specific bounce adapter (the webhook takes a generic payload), SPF/DKIM/DMARC guidance.

## Invites and handover

- `POST/GET /api/invites`, `DELETE /api/invites/:id` (`roles:manage`; you can only offer roles whose permissions you hold).
  The email links to `<app>/invite/accept?token=...` (SPA route to build): `GET /api/invites/accept/:token` previews,
  `POST /api/invites/accept {token, firstName?, lastName?}` creates or links the member, grants the roles, signs in
  (cookie; 2FA members get a half-open session).
- `POST /api/handovers {incoming:[{email,roleIds,...}], outgoing:{memberIds, roleIds}, mode, effectiveAt?}`:
  invites the incoming board and removes `outgoing.roleIds` from `outgoing.memberIds`: `IMMEDIATE` now (refused with
  `handover.would_lock_out` if nobody else could manage roles), `ON_ACCEPTANCE` when every live invite is accepted,
  `AT_DATE` (grants get `expiresAt`, a job closes the handover). `POST /:id/complete` forces it, `POST /:id/cancel` revokes
  open invites and restores AT_DATE grants.

## Full export, DPA, sessions

- `POST /api/exports {kind:"FULL", params:{format:"csv"|"xlsx"}}` (needs `settings:manage` + `members:export`): ZIP with one CSV per
  entity (or `export.xlsx`), `manifest.json`, `README.txt`; no credentials/hashes, member IBAN in clear. Export list/get now
  show only kinds the caller could create.
- DPA: `GET /api/settings/dpa`, `POST /api/settings/dpa/sign`, `GET /api/settings/dpa/signatures/:id/pdf` (`settings:manage`).
  Text is versioned in `packages/core/src/dpa/text.ts` (`DPA_VERSION`); the signature stores signer, title, time, IP and text hash.
- Own sessions: `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`, `POST /api/auth/sessions/revoke-others`.
  Calendar: `GET /api/calendar/links`, `POST /api/calendar/links/:scope/reset`.
