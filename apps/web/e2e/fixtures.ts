import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
} from "@playwright/test"
import { apiAs, storageState, personaCookie, type Api } from "./helpers/api"
import { PERSONAS, TENANTS, type PersonaKey } from "./helpers/env"

export interface Session {
  page: Page
  ctx: BrowserContext
  errors: string[]
}

interface Fixtures {
  /** Opens a signed-in browser context for a persona (closed after the test). */
  as: (
    key: PersonaKey,
    opts?: { width?: number; locale?: string }
  ) => Promise<Session>
  /** Anonymous browser context on a tenant. */
  anon: (
    tenant?: keyof typeof TENANTS,
    opts?: { width?: number; locale?: string }
  ) => Promise<Session>
  api: (key: PersonaKey) => Promise<Api>
}

// Chromium reports Playwright's own injected scripts being blocked in the sandboxed mail preview iframe.
const IGNORED_ERRORS = [
  /Blocked script execution in 'about:srcdoc'/,
  /status of 40[134]/,
  /Failed to load resource: .*40[134]/,
]

function track(page: Page): string[] {
  const errors: string[] = []
  page.on("console", (m) => {
    if (m.type() === "error" && !IGNORED_ERRORS.some((r) => r.test(m.text())))
      errors.push(`${m.text()} @ ${m.location().url}`)
  })
  page.on("pageerror", (e) => errors.push(`PAGEERROR ${e.message}`))
  return errors
}

export const test = base.extend<Fixtures>({
  as: async ({ browser }, use) => {
    const ctxs: BrowserContext[] = []
    await use(async (key, opts = {}) => {
      const p = PERSONAS[key]
      const cookie = await personaCookie(key)
      const ctx = await browser.newContext({
        baseURL: TENANTS[p.tenant].url,
        storageState: storageState(p.tenant, cookie),
        viewport: {
          width: opts.width ?? 1280,
          height: (opts.width ?? 1280) < 500 ? 844 : 900,
        },
        locale: opts.locale ?? "nl-NL",
        acceptDownloads: true,
      })
      ctxs.push(ctx)
      const page = await ctx.newPage()
      return { page, ctx, errors: track(page) }
    })
    for (const c of ctxs) await c.close()
  },
  anon: async ({ browser }, use) => {
    const ctxs: BrowserContext[] = []
    await use(async (tenant = "demo", opts = {}) => {
      const ctx = await browser.newContext({
        baseURL: TENANTS[tenant].url,
        viewport: {
          width: opts.width ?? 1280,
          height: (opts.width ?? 1280) < 500 ? 844 : 900,
        },
        locale: opts.locale ?? "nl-NL",
        acceptDownloads: true,
      })
      ctxs.push(ctx)
      const page = await ctx.newPage()
      return { page, ctx, errors: track(page) }
    })
    for (const c of ctxs) await c.close()
  },
  api: async ({}, use) => {
    await use((key) => apiAs(key))
  },
})

export { expect }
