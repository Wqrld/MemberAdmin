import type { DemoStartInput } from "@memberadmin/contracts"
import { api } from "@/lib/api-client"

export type DemoRole = DemoStartInput["role"]

export interface DemoStarted {
  url: string
  expiresAt: string
}

export interface DemoMailSummary {
  id: string
  toEmail: string
  subject: string
  attachments: string[]
  createdAt: string
}

export interface DemoMail extends DemoMailSummary {
  fromName: string | null
  html: string
}

export const startDemo = (input: DemoStartInput) =>
  api.post<DemoStarted>("/demo/start", input)

export const resetDemo = (input: DemoStartInput) =>
  api.post<DemoStarted>("/demo/reset", input)

export const fetchMailbox = () =>
  api.get<{ items: DemoMailSummary[] }>("/demo/mailbox")

export const fetchMail = (id: string) =>
  api.get<DemoMail>(`/demo/mailbox/${id}`)
