/**
 * Reads the total and the purchase date out of receipt text: OCR output from a
 * photo (Tesseract) or the text layer of a PDF. Pure and synchronous, so it is
 * unit-tested against sample receipts (`apps/web/tests/parse-receipt.test.ts`).
 *
 * It only ever suggests: the form puts the result into empty fields and marks
 * them "read from receipt — check". When unsure it answers null, because an
 * empty field is better than a confidently wrong one.
 */

export interface ReceiptReading {
  /** The receipt total in cents, or null when no plausible total was found. */
  amountCents: number | null
  /** Purchase date as YYYY-MM-DD, never after `today`; null when none found. */
  spentOn: string | null
}

export interface ParseReceiptOptions {
  /** The day the member is filling in the form: a Date (local day) or YYYY-MM-DD. */
  today: Date | string
  /** Older dates are ignored as noise (a birthday, a "member since"). Default 2 years. */
  maxAgeDays?: number
}

/** Same ceiling as `expenseClaimLineInputSchema.amountCents`. */
const MAX_CENTS = 100_000_00

// --- Amounts ------------------------------------------------------------------------

/** "Totaal", "te betalen": the receipt says this is the total. */
const TOTAL =
  /\b(eind\s?totaal|totaal(?:bedrag)?|total[e]?|te\s?betalen|tebetalen|amount\s?due|balance\s?due|to\s?pay|grand\s?total)\b/i
/** How it was paid: usually the total again, a good second choice. */
const PAID =
  /\b(pin(?:nen)?|gepind|betaald|paid|betaling|payment|maestro|v\s?pay|visa|mastercard|debit|card|kaart|bankpas|contactloos|ideal|bedrag|amount)\b/i
const SUBTOTAL = /\bsub\s?-?\s?tota/i
const TAX = /\b(btw|b\.t\.w\.?|vat|tax|excl\.?|exclusief)\b/i
const INCLUDING = /\b(incl\.?|inclusief|including)\b/i
/** Lines whose amount is never the total: change, cash handed over, discounts, deposits. */
const NOT_TOTAL =
  /\b(wisselgeld|change|retour|terug|korting|discount|besparing|bespaard|voordeel|saved|savings|you\s?saved|contant|cash|tendered|ontvangen|statiegeld|fooi|tip|zegels|punten|points|spaar\w*)\b/i
/** A time of day, which on some receipts looks like an amount ("14.32 uur"). */
const TIME =
  /\b\d{1,2}[:.]\d{2}(?:[:.]\d{2})?\s?(?:uur|u|h)\b|\b\d{1,2}:\d{2}\b/i

/**
 * An amount with exactly two decimals: "12,50", "1.234,56", "1,234.56",
 * optionally after "€"/"EUR". Not part of a longer number or date ("12.03.2026"),
 * not a percentage ("21,00%").
 */
const AMOUNT =
  /(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+)[.,](\d{2})(?![.,]?\d)(?!\s?%)/g

interface Candidate {
  cents: number
  tier: number
}

/** Common OCR slips inside numbers: "12,5O" → "12,50", "l2,50" → "12,50". */
function repairDigits(line: string): string {
  return line.replace(/[\dOoIl|]+[.,][\dOoIl|]{2}(?![A-Za-z])/g, (token) =>
    /\d/.test(token)
      ? token.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1")
      : token
  )
}

function amountsIn(line: string): number[] {
  const found: number[] = []
  for (const match of line.matchAll(AMOUNT)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    // "1,00-" and "-1,00" are refunds or discounts, never the total.
    const before = line.slice(Math.max(0, start - 3), start)
    if (/-\s?(?:€|eur)?\s?$/i.test(before) || line[end] === "-") continue
    const cents =
      Number(match[1]!.replace(/[.,]/g, "")) * 100 + Number(match[2])
    if (cents > 0 && cents <= MAX_CENTS) found.push(cents)
  }
  return found
}

/** A line holding nothing but amounts and currency signs: a total's value printed under its label. */
function onlyAmounts(line: string): boolean {
  return (
    amountsIn(line).length > 0 &&
    !/[a-z]/i.test(line.replace(/\beur\b/gi, "").replace(AMOUNT, ""))
  )
}

function classify(line: string): number {
  if (SUBTOTAL.test(line) || NOT_TOTAL.test(line)) return 0
  const tax = TAX.test(line) && !INCLUDING.test(line)
  if (TOTAL.test(line)) return tax ? 0 : 3
  if (tax) return 0
  if (PAID.test(line)) return 2
  return 1
}

function findAmount(lines: string[], dateLines: Set<number>): number | null {
  const candidates: Candidate[] = []
  lines.forEach((line, index) => {
    const tier = classify(line)
    if (tier === 0) return
    let amounts = amountsIn(line)
    // "TOTAAL" with its value on the next line (narrow receipts, OCR columns).
    if (amounts.length === 0 && tier > 1) {
      const next = lines[index + 1]
      if (next && onlyAmounts(next)) amounts = amountsIn(next)
    }
    // An unlabelled number on a date/time line is more likely a time than money.
    if (tier === 1 && (dateLines.has(index) || TIME.test(line))) return
    for (const cents of amounts) candidates.push({ cents, tier })
  })
  if (candidates.length === 0) return null
  const best = Math.max(...candidates.map((c) => c.tier))
  // Within the best kind of line, the largest: "Totaal 12,50" beats "Totaal 2 art.".
  return Math.max(
    ...candidates.filter((c) => c.tier === best).map((c) => c.cents)
  )
}

// --- Dates -------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mrt: 3,
  maa: 3,
  mar: 3,
  apr: 4,
  mei: 5,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  okt: 10,
  oct: 10,
  nov: 11,
  dec: 12,
}
const MONTH_NAME =
  "(jan|feb|mrt|maa|mar|apr|mei|may|jun|jul|aug|sep|okt|oct|nov|dec)[a-z]*\\.?"

const ISO_DATE = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g
const NUMERIC_DATE =
  /(?<![\d.,])(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?![\d]|[.,]\d)/g
const DAY_MONTH_NAME = new RegExp(
  `\\b(\\d{1,2})[\\s.-]*${MONTH_NAME}[\\s.,-]*(\\d{4}|\\d{2})\\b`,
  "gi"
)
const MONTH_NAME_DAY = new RegExp(
  `\\b${MONTH_NAME}\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`,
  "gi"
)
const DATE_LABEL =
  /\b(datum|date|dat\.?|transactiedatum|aankoopdatum|factuurdatum|invoice\s?date|order\s?date)\b/i

const pad = (n: number) => String(n).padStart(2, "0")

function toIso(year: number, month: number, day: number): string | null {
  if (year < 100) year += 2000
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

function datesIn(line: string): string[] {
  const found: string[] = []
  for (const m of line.matchAll(ISO_DATE)) {
    const iso = toIso(Number(m[1]), Number(m[2]), Number(m[3]))
    if (iso) found.push(iso)
  }
  for (const m of line.matchAll(NUMERIC_DATE)) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])]
    // Day first, as in the Netherlands; month first only when day-first is impossible.
    const iso = toIso(y, b, a) ?? toIso(y, a, b)
    if (iso) found.push(iso)
  }
  for (const m of line.matchAll(DAY_MONTH_NAME)) {
    const month = MONTHS[m[2]!.toLowerCase().slice(0, 3)]
    const iso = month ? toIso(Number(m[3]), month, Number(m[1])) : null
    if (iso) found.push(iso)
  }
  for (const m of line.matchAll(MONTH_NAME_DAY)) {
    const month = MONTHS[m[1]!.toLowerCase().slice(0, 3)]
    const iso = month ? toIso(Number(m[3]), month, Number(m[2])) : null
    if (iso) found.push(iso)
  }
  return found
}

function isoDay(value: Date | string): string {
  if (typeof value === "string") return value.slice(0, 10)
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

function daysBefore(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const date = new Date(Date.UTC(y!, m! - 1, d! - days))
  return date.toISOString().slice(0, 10)
}

// --- Entry point ----------------------------------------------------------------------

export function parseReceiptText(
  text: string,
  options: ParseReceiptOptions
): ReceiptReading {
  const today = isoDay(options.today)
  const oldest = daysBefore(today, options.maxAgeDays ?? 730)
  const lines = text
    .split(/\r?\n/)
    .map((line) => repairDigits(line.replace(/\s+/g, " ").trim()))
    .filter((line) => line.length > 0)

  const labelled: string[] = []
  const other: string[] = []
  const dateLines = new Set<number>()
  lines.forEach((line, index) => {
    const dates = datesIn(line)
    if (dates.length > 0) dateLines.add(index)
    for (const date of dates) {
      if (date > today || date < oldest) continue
      ;(DATE_LABEL.test(line) ? labelled : other).push(date)
    }
  })
  // A labelled date wins; otherwise the most recent one ("bewaar tot" dates are in the future and already gone).
  const pool = labelled.length > 0 ? labelled : other
  const spentOn =
    pool.length > 0 ? pool.reduce((a, b) => (b > a ? b : a)) : null

  return { amountCents: findAmount(lines, dateLines), spentOn }
}
