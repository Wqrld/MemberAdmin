export const WEB_PORT = 5173
export const API_URL = "http://127.0.0.1:3000"
export const MAILPIT = "http://127.0.0.1:58025"

export const TENANTS = {
  demo: { slug: "demo", host: "demo.localhost", url: "http://demo.localhost:5173" },
  alfa: { slug: "testalfa", host: "testalfa.localhost", url: "http://testalfa.localhost:5173" },
} as const
export type TenantKey = keyof typeof TENANTS

export const PERSONAS = {
  board: { tenant: "demo", email: "voorzitter@demo.test" },
  trainer: { tenant: "demo", email: "trainer@demo.test" },
  member: { tenant: "demo", email: "lid0@demo.test" },
  member2: { tenant: "demo", email: "lid1@demo.test" },
  member3: { tenant: "demo", email: "lid2@demo.test" },
  alfaBoard: { tenant: "alfa", email: "anna@testalfa.test" },
} as const satisfies Record<string, { tenant: TenantKey; email: string }>
export type PersonaKey = keyof typeof PERSONAS

/** Unique per run so the suite can be re-run without clean-up races. */
export const RUN = Date.now().toString(36)
