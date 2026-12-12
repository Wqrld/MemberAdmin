<div align="center">

# MemberAdmin (early access)

**Run your student association without the spreadsheet.**

Members, activities, dues and email in one place, for university sports and culture associations.

![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-c2410c) ![Built with AI assistance](https://img.shields.io/badge/built%20with-AI%20assistance-1c1917)

<img src="docs/screenshots/hero.png" alt="The board's member register on desktop next to the member home screen on a phone" width="100%">

</div>

## Why

Most associations get by with an Excel list, a Google Form, Tikkie and a mailing list, and every year a new board has to work out how it all fits together. MemberAdmin replaces those with one tool. It's built around September intake, yearly dues and board handovers.

## Features

- **Members:** sign-up forms with board approval, a member register with filters and custom fields, Excel/CSV import, resignations
- **Activities:** sign-ups with a capacity limit and waiting list, recurring activities, attendance, a calendar feed
- **Money:** invoices, yearly dues, SEPA direct debit through your own bank, bank statement import (CAMT.053), a list of who still owes money
- **Email:** newsletters, reminders and email templates in your association's branding
- **Board:** roles and permissions, committees, board handover, audit log, data exports
- **Branding:** your colours and logo; Dutch and English

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/admin.png" alt="Setup checklist for a new board"><p align="center"><sub>A setup checklist gets a new board ready for September</sub></p></td>
<td width="50%"><img src="docs/screenshots/approvals.png" alt="Reviewing applications"><p align="center"><sub>Review applications one by one</sub></p></td>
</tr>
<tr>
<td><img src="docs/screenshots/admin-activity.png" alt="Activity with registrations and waiting list"><p align="center"><sub>See who's coming, who's waiting and who showed up</sub></p></td>
<td><img src="docs/screenshots/branding.png" alt="Branding settings with live preview"><p align="center"><sub>Your colours, checked for contrast</sub></p></td>
</tr>
</table>

<table>
<tr>
<td width="25%"><img src="docs/screenshots/member-home.png" alt="Member home screen"></td>
<td width="25%"><img src="docs/screenshots/member-activity.png" alt="Signing up for an activity"></td>
</tr>
</table>

## Try it

You need Docker.

```sh
docker compose -f docker-compose.dev.yml up -d
```

Open http://demo.localhost:58180 and sign in as `voorzitter@demo.test` (board) or `lid0@demo.test` (member). The sign-in link arrives in the mail viewer at http://demo.localhost:58180/mailpit/.

For production, see [docs/deploy.md](docs/deploy.md).

## Beta and planned

With `PRODUCTION_MODE` on (the default when `NODE_ENV=production`), beta modules are hidden. You can turn one on for a single association with `npm run tenant:beta`. See [docs/production-mode.md](docs/production-mode.md).

Beta:

- **Online payments:** iDEAL via Mollie for invoices, sign-up fees and tickets. Only tested against Mollie's test mode so far.
- **Tickets and check-in:** QR tickets and a door scanner
- **Activity tab:** drinks and extras on a tab, billed periodically
- **Expense claims:** receipts, approval and SEPA payouts
- **Teams:** rosters, trainings and attendance
- **Sponsors:** sponsor banners in the member portal
- **Custom domains**
- **API keys and webhooks**
- **Import presets for Congressus and Conscribo**
- **Installable app (PWA) and privacy mode**

<table>
<tr>
<td width="25%"><img src="docs/screenshots/member-tickets.png" alt="QR ticket (beta)"></td>
<td width="25%"><img src="docs/screenshots/member-payments.png" alt="Paying with iDEAL (beta)"></td>
<td width="50%"></td>
</tr>
</table>

Experimental: a public demo at `/demo`.

Not built yet: billing associations after the trial, an admin console for operators, error tracking.

## Built with AI assistance

Much of this code and documentation was written with large language models as an experiment. It handles personal data and money, so review it and do your own security check before you use it with real members. Please report security problems privately, not in a public issue.

## License

[AGPL-3.0](LICENSE). You're free to use, change and self-host it. If you offer a modified version to others as a service, you must share your changes under the same license.
