import type { TFunction } from "i18next"
import type { ImportRowIssue } from "@memberadmin/contracts"

/**
 * The import validator writes English sentences. Recognise them by code and
 * pull the quoted value / row number out so they can be shown in the UI language.
 */
const PATTERNS: Record<string, RegExp> = {
  email_invalid: /^"(.*)" is not a valid email/,
  iban_invalid: /^"(.*)" is not a valid IBAN/,
  bic_invalid: /^"(.*)" is not a valid BIC/,
  duplicate_in_file: /^Same email as row (\d+)/,
  custom_field_unknown: /^No custom field "(.*)"/,
  country_unknown: /^Unknown country "(.*)"/,
  postcode_invalid: /^"(.*)" is not a Dutch postcode/,
  phone_invalid: /^"(.*)" does not look like/,
  locale_unknown: /^Unknown language "(.*)"/,
  date_invalid: /^"(.*)" is not a date/,
  status_unknown: /^Unknown status "(.*)"/,
  tier_unknown: /^No membership type named "(.*)"/,
  group_unknown: /^No group named "(.*)"/,
  too_long: /^(\w+) is longer than (\d+)/,
  name_split: /^Split "(.*)" into/,
  // Field policy: the value is a member column, shown by its import label.
  field_off: /^"(.*)" is switched off/,
  field_required: /^(\w+) is required by/,
}

const PLAIN = new Set([
  "email_unmapped",
  "name_unmapped",
  "email_missing",
  "last_name_missing",
  "first_name_missing",
  "date_future",
  "dates_inverted",
  "email_trashed",
  "email_exists",
  "tier_ignored",
])

export function issueMessage(t: TFunction, issue: ImportRowIssue): string {
  const key =
    issue.code === "email_exists" && issue.message.includes("updated")
      ? "issue.email_exists_update"
      : `issue.${issue.code}`
  if (PLAIN.has(issue.code)) {
    return t(key, { defaultValue: issue.message })
  }
  const pattern = PATTERNS[issue.code]
  const match = pattern?.exec(issue.message)
  if (match) {
    const value =
      issue.code === "field_off" || issue.code === "field_required"
        ? t(`targets.${match[1]}`, { defaultValue: match[1] })
        : match[1]
    return t(key, { value, extra: match[2], defaultValue: issue.message })
  }
  return issue.message
}
