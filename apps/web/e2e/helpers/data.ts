import { RUN } from "./env"
import type { Api } from "./api"

let seq = 0
/** Unique, readable token per call: stable for the run, different across runs. */
export const uniq = (prefix = "") => `${prefix}${RUN}${(seq++).toString(36)}`

/** A syntactically valid Dutch IBAN (mod-97) with a random account number. */
export function makeIban(bank = "ABNA"): string {
  const account = String(
    Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000
  )
  const bban = `${bank}${account}`
  const digits = (s: string) =>
    s.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))
  const rem = BigInt(digits(bban + "NL00")) % 97n
  const check = String(98n - rem).padStart(2, "0")
  return `NL${check}${bban}`
}

export async function findMember(
  api: Api,
  email: string,
  opts: { trashed?: boolean } = {}
) {
  const r = await api.get(
    `/members?q=${encodeURIComponent(email)}&pageSize=50${opts.trashed ? "&trashed=true" : ""}`
  )
  return (
    (r.items as any[]).find(
      (m) => m.email.toLowerCase() === email.toLowerCase()
    ) ?? null
  )
}

/** GDPR erase used for test clean-up (anonymises, frees nothing but hides the record). */
export async function eraseByEmail(api: Api, email: string) {
  for (const trashed of [false, true]) {
    const m = await findMember(api, email, { trashed })
    if (m) {
      await api.call("DELETE", `/members/${m.id}`)
      return
    }
  }
}
