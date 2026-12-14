import { MAILPIT } from "./env"

export interface MailMessage {
  ID: string
  Subject: string
  Created: string
  To: { Address: string }[]
}

async function mp<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${MAILPIT}${path}`, init)
  if (!res.ok) throw new Error(`Mailpit ${path} -> ${res.status}`)
  return (await res.json()) as T
}

/** Polls Mailpit for a message to `to` created at/after `since` (ms epoch). */
export async function waitForMail(
  to: string,
  opts: { since: number; subject?: RegExp; timeoutMs?: number } = { since: 0 }
): Promise<MailMessage> {
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000)
  for (;;) {
    const res = await mp<{ messages: MailMessage[] }>(
      `/api/v1/search?query=${encodeURIComponent(`to:${to}`)}&limit=20`
    )
    const hit = res.messages.find(
      (m) =>
        new Date(m.Created).getTime() >= opts.since - 1000 &&
        (!opts.subject || opts.subject.test(m.Subject))
    )
    if (hit) return hit
    if (Date.now() > deadline)
      throw new Error(`No mail to ${to} (${opts.subject ?? "any"})`)
    await new Promise((r) => setTimeout(r, 700))
  }
}

export interface FullMail {
  HTML: string
  Text: string
  Subject: string
  ID: string
}

export async function getMail(id: string): Promise<FullMail> {
  return mp<FullMail>(`/api/v1/message/${id}`)
}

export async function getHeaders(
  id: string
): Promise<Record<string, string[]>> {
  return mp<Record<string, string[]>>(`/api/v1/message/${id}/headers`)
}

export function linksOf(mail: FullMail): string[] {
  return [...mail.HTML.matchAll(/href="([^"]+)"/g)].map((m) =>
    m[1]!.replaceAll("&amp;", "&")
  )
}

/** The first link in the mail whose URL contains `needle`. */
export function linkMatching(mail: FullMail, needle: string): string {
  const l = linksOf(mail).find((u) => u.includes(needle))
  if (!l)
    throw new Error(`No link containing ${needle} in mail "${mail.Subject}"`)
  return l
}

export async function deleteMail(id: string): Promise<void> {
  await fetch(`${MAILPIT}/api/v1/messages`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ IDs: [id] }),
  })
}
