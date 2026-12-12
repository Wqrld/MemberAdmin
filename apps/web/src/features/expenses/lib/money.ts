/**
 * Euro amounts as people type them, to and from integer cents.
 *
 * Pure (no i18n import) so the unit tests can load it without the app.
 */

/**
 * "12,50", "12.50", "€ 12", "1.234,56", "1,234.56" → cents. Null when the
 * input is not an amount or has more than two decimals.
 *
 * With one kind of separator: a comma is always decimal (Dutch); a dot is
 * decimal unless it groups exactly three digits ("1.250" is twelve hundred
 * fifty, "12.50" is twelve fifty). With both, the last one is the decimal.
 */
export function parseAmountToCents(input: string): number | null {
  const raw = input.replace(/[\s\u00a0€]/g, "").replace(/^eur/i, "")
  if (!/^\d[\d.,]*$/.test(raw)) return null

  const lastComma = raw.lastIndexOf(",")
  const lastDot = raw.lastIndexOf(".")
  let integer: string
  let fraction = ""

  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = Math.max(lastComma, lastDot)
    const group = decimal === lastComma ? "." : ","
    integer = raw.slice(0, decimal)
    fraction = raw.slice(decimal + 1)
    if (!new RegExp(`^\\d{1,3}(\\${group}\\d{3})*$`).test(integer)) return null
    integer = integer.split(group).join("")
  } else if (lastComma >= 0) {
    if (raw.indexOf(",") !== lastComma) return null
    integer = raw.slice(0, lastComma)
    fraction = raw.slice(lastComma + 1)
  } else if (lastDot >= 0) {
    if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
      integer = raw.split(".").join("")
    } else {
      if (raw.indexOf(".") !== lastDot) return null
      integer = raw.slice(0, lastDot)
      fraction = raw.slice(lastDot + 1)
    }
  } else {
    integer = raw
  }

  if (!/^\d+$/.test(integer) || !/^\d{0,2}$/.test(fraction)) return null
  const cents = Number(integer) * 100 + Number(fraction.padEnd(2, "0"))
  return Number.isSafeInteger(cents) ? cents : null
}

/** Cents → what goes back into the input: "12,50" (or "12.50" in English). */
export function centsToInput(cents: number, decimalSeparator = ","): string {
  const whole = Math.floor(cents / 100)
  const rest = String(cents % 100).padStart(2, "0")
  return `${whole}${decimalSeparator}${rest}`
}
