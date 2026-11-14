import type { Page } from "@playwright/test"
import { test, expect } from "./fixtures"

/** i18n + mobile smoke: key pages in nl and en at 390px. */
const PUBLIC = ["/", "/activities", "/join", "/login"]
const MEMBER = ["/", "/agenda", "/payments", "/profile", "/profile/mandate", "/profile/notifications", "/committees"]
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

async function inspect(page: Page, path: string, errorText: RegExp): Promise<string[]> {
  const problems: string[] = []
  await page.goto(path)
  await page.waitForLoadState("networkidle")
  await page.waitForTimeout(300)
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }))
  if (overflow.scroll > overflow.width + 1) problems.push(`horizontal overflow ${overflow.scroll} > ${overflow.width}`)
  const body = await page.locator("body").innerText()
  if (errorText.test(body)) problems.push("error state shown")
  // The overview's recent-activity feed shows audit action codes (member.updated ...) by design.
  const raw = path === "/admin" ? [] : await page.evaluate((src) => {
    const re = new RegExp(src)
    return [...document.querySelectorAll("body *")]
      .filter((el) => el.children.length === 0)
      .map((el) => (el.textContent ?? "").trim())
      .filter((t) => t.length > 0 && t.length < 80 && re.test(t) && !t.includes("@") && !/\.(csv|xlsx|xml|pdf)$/i.test(t))
  }, RAW_KEY.source)
  if (raw.length) problems.push(`raw i18n keys: ${[...new Set(raw)].join(", ")}`)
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
        if (errors.length > before) p.push(`console: ${errors.slice(before).join(" | ")}`)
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
        if (errors.length > before) p.push(`console: ${errors.slice(before).join(" | ")}`)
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
        if (errors.length > before) p.push(`console: ${errors.slice(before).join(" | ")}`)
        if (p.length) failures.push(`${path}: ${p.join("; ")}`)
      }
      expect(failures).toEqual([])
    })
  })
}
