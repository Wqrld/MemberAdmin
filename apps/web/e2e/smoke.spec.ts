import type { Page } from "@playwright/test"
import { MODULES, moduleDef } from "@memberadmin/contracts"
import { moduleForRoute } from "../src/app/route-modules"
import { test, expect } from "./fixtures"

/** i18n + mobile smoke: key pages in nl and en at 390px. */
const PUBLIC = ["/", "/activities", "/join", "/login"]
const MEMBER = [
  "/",
  "/agenda",
  "/payments",
  "/profile",
  "/profile/mandate",
  "/profile/notifications",
  "/committees",
]
const ADMIN = [
  "/admin",
  "/admin/members",
  "/admin/members/approvals",
  "/admin/members/import",
  "/admin/activities",
  "/admin/finance",
  "/admin/finance/invoices",
  "/admin/finance/debtors",
  "/admin/finance/runs",
  "/admin/finance/collections",
  "/admin/finance/bank",
  "/admin/campaigns",
  "/admin/settings",
  "/admin/settings/board",
  "/admin/roles",
  "/admin/groups",
]
const LOCALES = [
  { locale: "nl-NL", error: /Er ging iets mis/ },
  { locale: "en-GB", error: /Something went wrong/ },
]

/** Visible text that looks like an unresolved i18n key (`feature.section.key`). */
const RAW_KEY = /^[a-z][A-Za-z0-9]*(?:\.[a-zA-Z][A-Za-z0-9_]*){1,}$/

async function inspect(
  page: Page,
  path: string,
  errorText: RegExp
): Promise<string[]> {
  const problems: string[] = []
  await page.goto(path)
  await page.waitForLoadState("networkidle")
  await page.waitForTimeout(300)
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }))
  if (overflow.scroll > overflow.width + 1)
    problems.push(`horizontal overflow ${overflow.scroll} > ${overflow.width}`)
  const body = await page.locator("body").innerText()
  if (errorText.test(body)) problems.push("error state shown")
  // The overview's recent-activity feed shows audit action codes (member.updated ...) by design.
  const raw =
    path === "/admin"
      ? []
      : await page.evaluate((src) => {
          const re = new RegExp(src)
          return [...document.querySelectorAll("body *")]
            .filter((el) => el.children.length === 0)
            .map((el) => (el.textContent ?? "").trim())
            .filter(
              (t) =>
                t.length > 0 &&
                t.length < 80 &&
                re.test(t) &&
                !t.includes("@") &&
                !/\.(csv|xlsx|xml|pdf)$/i.test(t)
            )
        }, RAW_KEY.source)
  if (raw.length)
    problems.push(`raw i18n keys: ${[...new Set(raw)].join(", ")}`)
  return problems
}

for (const { locale, error } of LOCALES) {
  test.describe(`smoke ${locale} @390px`, () => {
    test("public pages", async ({ anon }) => {
      const { page, errors } = await anon("demo", { width: 390, locale })
      const failures: string[] = []
      for (const path of PUBLIC) {
        const before = errors.length
        const p = await inspect(page, path, error)
        if (errors.length > before)
          p.push(`console: ${errors.slice(before).join(" | ")}`)
        if (p.length) failures.push(`${path}: ${p.join("; ")}`)
      }
      expect(failures).toEqual([])
    })

    test("member pages", async ({ as }) => {
      const { page, errors } = await as("member", { width: 390, locale })
      const failures: string[] = []
      for (const path of MEMBER) {
        const before = errors.length
        const p = await inspect(page, path, error)
        if (errors.length > before)
          p.push(`console: ${errors.slice(before).join(" | ")}`)
        if (p.length) failures.push(`${path}: ${p.join("; ")}`)
      }
      expect(failures).toEqual([])
    })

    test("admin pages", async ({ as }) => {
      const { page, errors } = await as("board", { width: 390, locale })
      const failures: string[] = []
      for (const path of ADMIN) {
        const before = errors.length
        const p = await inspect(page, path, error)
        if (errors.length > before)
          p.push(`console: ${errors.slice(before).join(" | ")}`)
        if (p.length) failures.push(`${path}: ${p.join("; ")}`)
      }
      expect(failures).toEqual([])
    })
  })
}

/**
 * Production mode (docs/production-mode.md). Runs only against an API started
 * with PRODUCTION_MODE=true, and E2E_PRODUCTION_MODE=1 set for Playwright:
 * nothing of a beta or experimental module or feature may be reachable from the
 * navigation, and hidden pages do not exist.
 */
const PRODUCTION = process.env.E2E_PRODUCTION_MODE === "1"

function nonStable(href: string): string | null {
  const path = new URL(href, "http://x").pathname
  const module = moduleForRoute(path)
  return module && moduleDef(module).maturity !== "stable"
    ? `${path} (${module})`
    : null
}

async function sidebarLinks(page: Page): Promise<string[]> {
  return page
    .locator('[data-sidebar="sidebar"] a[href]')
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""))
}

/** Clicks every command-palette entry in turn and returns where each one went. */
async function paletteTargets(page: Page): Promise<string[]> {
  const options = page.getByRole("dialog").getByRole("option")
  await page.keyboard.press("Control+k")
  await expect(options.first()).toBeVisible()
  const count = await options.count()
  expect(count).toBeGreaterThan(0)
  await page.keyboard.press("Escape")
  const targets: string[] = []
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Control+k")
    await expect(options.first()).toBeVisible()
    await options.nth(i).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await page.waitForLoadState("networkidle")
    targets.push(new URL(page.url()).pathname)
  }
  return targets
}

test.describe("production mode", () => {
  test.skip(
    !PRODUCTION,
    "needs an API with PRODUCTION_MODE=true and E2E_PRODUCTION_MODE=1"
  )

  for (const persona of ["board", "trainer", "member"] as const) {
    test(`${persona}: navigation offers only stable modules and features`, async ({
      as,
    }) => {
      const desktop = await as(persona, { width: 1280, locale: "en-GB" })
      const found: string[] = []
      const starts =
        persona === "board" ? ["/", "/admin", "/admin/settings"] : ["/"]
      for (const start of starts) {
        await desktop.page.goto(start)
        await desktop.page.waitForLoadState("networkidle")
        const links = await sidebarLinks(desktop.page)
        expect(links.length, `sidebar on ${start}`).toBeGreaterThan(0)
        found.push(...links)
      }
      // The user menu: no "Install app" (pwaInstall is beta). The demo association speaks Dutch.
      await desktop.page.goto("/")
      await desktop.page
        .locator('[data-sidebar="footer"] button')
        .last()
        .click()
      await expect(
        desktop.page.getByRole("menuitem", { name: /^(Profile|Profiel)$/ })
      ).toBeVisible()
      await expect(
        desktop.page.getByRole("menuitem", {
          name: /Install app|App installeren/,
        })
      ).toHaveCount(0)
      await desktop.page.keyboard.press("Escape")
      found.push(...(await paletteTargets(desktop.page)))

      const mobile = await as(persona, { width: 390, locale: "en-GB" })
      await mobile.page.goto("/")
      await mobile.page.waitForLoadState("networkidle")
      const bottom = await mobile.page
        .getByRole("navigation", { name: /primary|hoofd/i })
        .locator("a[href]")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""))
      expect(bottom.length).toBeGreaterThan(0)
      found.push(...bottom)

      expect(found.map(nonStable).filter(Boolean)).toEqual([])
    })
  }

  test("hidden pages do not exist, even by URL", async ({ as }) => {
    const { page } = await as("board", { width: 1280, locale: "en-GB" })
    for (const path of [
      "/expenses",
      "/scan",
      "/admin/finance/tab",
      "/teams",
      "/tickets",
      "/admin/teams",
    ]) {
      await page.goto(path)
      await expect(
        page.getByText(/Page not found|Pagina niet gevonden/),
        path
      ).toBeVisible()
    }
  })

  test("settings show no hidden module or feature", async ({ as }) => {
    const { page } = await as("board", { width: 1280, locale: "en-GB" })
    await page.goto("/admin/settings/modules")
    await expect(page.locator("#module-activities")).toBeVisible()
    for (const def of MODULES) {
      await expect(page.locator(`#module-${def.key}`), def.key).toHaveCount(
        def.maturity === "stable" ? 1 : 0
      )
    }
    await page.goto("/admin/settings")
    await expect(page.locator("main h1").first()).toBeVisible()
    await page.waitForLoadState("networkidle")
    await expect(page.getByText(/Privacy mode|Privacymodus/i)).toHaveCount(0)
  })
})
