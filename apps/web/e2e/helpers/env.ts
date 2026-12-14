/**
 * Defaults match the loopback dev setup (API :3000, Vite :5173, Mailpit :58025).
 * For the Docker dev stack, which publishes only Vite, point everything at that
 * one port: `E2E_WEB_PORT=58180 E2E_API_URL=http://127.0.0.1:58180
 * E2E_MAILPIT=http://127.0.0.1:58180/mailpit` (Vite proxies /api and /mailpit).
 */
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5173)
export const API_URL = process.env.E2E_API_URL ?? "http://127.0.0.1:3000"
export const MAILPIT = process.env.E2E_MAILPIT ?? "http://127.0.0.1:58025"

export const TENANTS = {
  demo: {
    slug: "demo",
    host: "demo.localhost",
    url: `http://demo.localhost:${WEB_PORT}`,
  },
  alfa: {
    slug: "testalfa",
    host: "testalfa.localhost",
    url: `http://testalfa.localhost:${WEB_PORT}`,
  },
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
