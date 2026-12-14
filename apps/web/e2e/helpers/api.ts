import fs from "node:fs"
import path from "node:path"
import {
  API_URL,
  PERSONAS,
  TENANTS,
  type PersonaKey,
  type TenantKey,
} from "./env"
import { hfetch } from "./http"
import { getMail, linkMatching, waitForMail } from "./mail"

const AUTH_DIR = path.join(import.meta.dirname, "..", ".auth")

export class ApiError extends Error {
  status: number
  body: unknown
  constructor(status: number, body: unknown, what: string) {
    super(`${what} -> ${status} ${JSON.stringify(body)?.slice(0, 400)}`)
    this.status = status
    this.body = body
  }
}

/**
 * Minimal API client. Talks to the API directly (not through Vite) with the
 * tenant `Host` header and, for state-changing calls, the SPA `Origin`, so the
 * CSRF guard sees the same thing a browser would send.
 */
export class Api {
  tenant: TenantKey
  cookie: string | null
  constructor(tenant: TenantKey, cookie: string | null = null) {
    this.tenant = tenant
    this.cookie = cookie
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const t = TENANTS[this.tenant]
    return {
      host: t.host,
      origin: t.url,
      ...(this.cookie ? { cookie: this.cookie } : {}),
      ...extra,
    }
  }

  async raw(
    method: string,
    p: string,
    body?: unknown,
    extra: Record<string, string> = {}
  ) {
    const isForm = body instanceof FormData
    const res = await hfetch(`${API_URL}/api${p}`, {
      method,
      headers: this.headers({
        ...(body !== undefined && !isForm
          ? { "content-type": "application/json" }
          : {}),
        ...extra,
      }),
      body:
        body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    })
    return res
  }

  async call<T = any>(
    method: string,
    p: string,
    body?: unknown,
    extra: Record<string, string> = {}
  ) {
    const res = await this.raw(method, p, body, extra)
    const text = await res.text()
    let parsed: unknown = text
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      /* not json */
    }
    return { status: res.status, body: parsed as T, res }
  }

  /** Strict: throws unless 2xx. */
  async json<T = any>(
    method: string,
    p: string,
    body?: unknown,
    extra: Record<string, string> = {}
  ) {
    const r = await this.call<T>(method, p, body, extra)
    if (r.status < 200 || r.status >= 300)
      throw new ApiError(r.status, r.body, `${method} ${p}`)
    return r.body
  }
  get = <T = any>(p: string) => this.json<T>("GET", p)
  post = <T = any>(p: string, b?: unknown, extra?: Record<string, string>) =>
    this.json<T>("POST", p, b ?? {}, extra)
  patch = <T = any>(p: string, b?: unknown) => this.json<T>("PATCH", p, b ?? {})
  put = <T = any>(p: string, b?: unknown) => this.json<T>("PUT", p, b ?? {})
  del = <T = any>(p: string, b?: unknown) => this.json<T>("DELETE", p, b)
}

function cookieFromResponse(res: Response): string {
  const set = res.headers.getSetCookie?.() ?? []
  const first = set[0]?.split(";")[0]
  if (!first) throw new Error("No session cookie in response")
  return first
}

/** Redeems a magic-link token via the API and returns the session cookie pair. */
export async function redeemToken(
  tenant: TenantKey,
  token: string
): Promise<string> {
  const api = new Api(tenant)
  const res = await api.raw("POST", "/auth/login/token", { token })
  if (!res.ok)
    throw new Error(`redeem failed ${res.status} ${await res.text()}`)
  return cookieFromResponse(res)
}

export function tokenFromLink(link: string): string {
  const t = new URL(link).searchParams.get("token")
  if (!t) throw new Error(`no token in ${link}`)
  return t
}

/** Requests a login link for `email`, reads it from Mailpit and redeems it. */
export async function loginWithMagicLink(
  tenant: TenantKey,
  email: string
): Promise<string> {
  const since = Date.now()
  const api = new Api(tenant)
  const r = await api.call("POST", "/auth/login/link", { email })
  if (r.status !== 202) throw new ApiError(r.status, r.body, "login link")
  const msg = await waitForMail(email, {
    since,
    subject: /inlog|log ?in|sign ?in/i,
  })
  const mail = await getMail(msg.ID)
  return redeemToken(
    tenant,
    tokenFromLink(linkMatching(mail, "/auth/callback"))
  )
}

/** Session cookie for a persona; cached on disk and re-validated so logins stay rare. */
export async function personaCookie(key: PersonaKey): Promise<string> {
  const p = PERSONAS[key]
  fs.mkdirSync(AUTH_DIR, { recursive: true })
  const file = path.join(AUTH_DIR, `${key}.txt`)
  if (fs.existsSync(file)) {
    const cookie = fs.readFileSync(file, "utf8")
    const me = await new Api(p.tenant, cookie).call("GET", "/auth/me")
    if (me.status === 200 && (me.body as any)?.user?.email === p.email)
      return cookie
  }
  const cookie = await loginWithMagicLink(p.tenant, p.email)
  fs.writeFileSync(file, cookie)
  return cookie
}

export async function apiAs(key: PersonaKey): Promise<Api> {
  return new Api(PERSONAS[key].tenant, await personaCookie(key))
}

/** Playwright storage state carrying a session cookie for the tenant host. */
export function storageState(tenant: TenantKey, cookie: string) {
  const i = cookie.indexOf("=")
  return {
    cookies: [
      {
        name: cookie.slice(0, i),
        value: cookie.slice(i + 1),
        domain: TENANTS[tenant].host,
        path: "/",
        httpOnly: true,
        secure: false,
        sameSite: "Lax" as const,
        expires: -1,
      },
    ],
    origins: [],
  }
}
