# Member filter language

One JSON language selects members everywhere: saved filters, `GET /api/members?filter=`,
bulk actions, member exports, the saved-filter preview, and (later) email audiences and
the public API. It is a **public API contract** (decision B7): fields and operators may be
added, never renamed or removed. Schema: `packages/contracts/src/member-filter.ts`
(`memberFilterSchema`). Compiler: `packages/core/src/services/member-filter.ts`.

## Shape

A filter is a **node**. A node is a combinator or a leaf:

```json
{ "and": [ <node>, ... ] }
{ "or":  [ <node>, ... ] }
{ "not": <node> }
{ "field": "<field>", "op": "<operator>", "value": <value> }
```

`{"and": []}` matches everyone; `{"or": []}` matches no one. Limits: depth 6, 60 nodes.
Unknown keys are rejected (strict), so typos fail loudly instead of matching everyone.
Text matching is case-insensitive. Dates are `YYYY-MM-DD` (or ISO date-time) and are compared
by UTC calendar day. `not` is applied per condition and is null-safe: `not city = Utrecht`
includes members that have no city.

## Fields and operators

| Field                                                                              | Operators                                                       | Value                                                                            |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `status`                                                                           | `in`, `notIn`                                                   | list of `PROSPECT PENDING_APPROVAL ACTIVE INACTIVE ALUMNUS REJECTED BLOCKED`     |
| `tierId`                                                                           | `in`, `notIn`                                                   | list of membership type ids; matches a live (active/pending/past due) membership |
| `groupId`                                                                          | `in`, `notIn`                                                   | list of group ids; current membership (started, not ended)                       |
| `committeeId`                                                                      | `in`, `notIn`                                                   | list of committee ids; current seat                                              |
| `roleId`                                                                           | `in`, `notIn`                                                   | list of role ids                                                                 |
| `q`                                                                                | `contains`                                                      | text; searches first name, last name, email, student number                      |
| `email firstName lastName phone city postalCode country studentNumber institution` | `eq ne contains startsWith in notIn isNull isNotNull`           | text, or list for `in`/`notIn`                                                   |
| `joinedAt leftAt createdAt dateOfBirth`                                            | `eq before onOrBefore after onOrAfter between isNull isNotNull` | date; `[from, to]` (inclusive) for `between`                                     |
| `overdue hasIban photoConsent hasMembership autoDeactivated`                       | `eq`                                                            | `true` / `false` (default `true`)                                                |
| `consent`                                                                          | `given`, `notGiven`                                             | consent purpose, e.g. `NEWSLETTER`                                               |
| `custom.<key>`                                                                     | `eq ne contains in isNull isNotNull`                            | per the custom field; `contains` also matches inside multi-select                |

`overdue`: has an OPEN or PARTIALLY_PAID charge past its due date.

## Example

Active or inactive members who joined in 2024 or later, in group A, not in Utrecht, who still
receive the newsletter:

```json
{
  "and": [
    { "field": "status", "op": "in", "value": ["ACTIVE", "INACTIVE"] },
    { "field": "joinedAt", "op": "onOrAfter", "value": "2024-01-01" },
    { "field": "groupId", "op": "in", "value": ["<group-uuid>"] },
    { "not": { "field": "city", "op": "eq", "value": "Utrecht" } },
    { "field": "consent", "op": "given", "value": "NEWSLETTER" }
  ]
}
```

## Where it is accepted

- `GET /api/members?filter=<url-encoded JSON>` and/or `savedFilterId=<uuid>`; AND-ed with the
  simple params (`q`, `status`, `groupId`, `committeeId`, `overdue`, `trashed`), which are
  themselves compiled through the same language.
- `POST /api/members/bulk` with exactly one of `ids`, `filter`, `savedFilterId` (+ `asOf`).
- `POST /api/saved-filters` (`definition`), `POST /api/saved-filters/preview` (returns `{count}`).
- Member exports created by the bulk `export` action.

## `as_of`

`?as_of=2025-12-31` (`asOf` in JSON bodies) evaluates the register as it stood at the end of
that day (UTC; an explicit time is kept as given):

- `status` comes from the status history (`member_status_changes`, latest change with
  `effectiveAt <= as_of`). Only members that already had a status then are candidates.
- `groupId`, `committeeId`, `tierId` and `consent` use their start/end (or given/withdrawn)
  dates.
- Everything else (name, city, custom fields, ...) is today's value; there is no history for it.

## Saved filters

`SavedFilter { name, description, definition, ownerId }`. `ownerId` null means shared with
everyone holding `members:read`; otherwise personal. Creating a shared filter needs
`members:write`; editing/deleting a personal one needs to be the owner, a shared one needs
`members:write`. The stored definition is exactly this language.
