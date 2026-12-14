import { test, expect } from "./fixtures"
import { Api, apiAs, loginWithMagicLink, storageState } from "./helpers/api"
import { eraseByEmail, uniq } from "./helpers/data"
import { TENANTS } from "./helpers/env"
import type { Page } from "@playwright/test"

/**
 * Activity tab (pay afterwards) end to end on the second association (clean
 * ledger, English UI): the treasurer turns the tab on in the billing settings,
 * a member signs up for a paid activity and sees it on the "Open tab" card,
 * the treasurer previews and bills the tab. Phone (390) and desktop (1280).
 */
const tag = uniq("tab")
const email = `e2e-tab-${tag}@e2e.test`.toLowerCase()
const PRICE = 750

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(1)
}

test.describe.serial("Activity tab", () => {
  test.use({ baseURL: TENANTS.alfa.url, locale: "en-GB" })
  let board: Api
  let member: Api
  let memberCookie = ""
  let memberId = ""
  let activityId = ""

  test.beforeAll(async () => {
    board = await apiAs("alfaBoard")
    // Start from "no tab" so the settings UI is what switches it on.
    await board.put("/settings/billing", { tabMode: "OFF", tabMinimumCents: 0 })
    const created = await board.post("/members", {
      firstName: "Tabby",
      lastName: `Tab${tag}`,
      email,
      status: "ACTIVE",
    })
    memberId = created.id
    memberCookie = await loginWithMagicLink("alfa", email)
    member = new Api("alfa", memberCookie)
  })

  test.afterAll(async () => {
    if (activityId)
      await board.call("POST", `/activities/${activityId}/cancel`, {})
    await board.put("/settings/billing", { tabMode: "OFF" })
    await eraseByEmail(board, email)
  })

  for (const width of [390, 1280]) {
    test(`treasurer sets up the tab in billing settings (${width}px)`, async ({
      browser,
    }) => {
      // Each viewport starts from "no tab", so saving is a real change.
      await board.put("/settings/billing", {
        tabMode: "OFF",
        tabMinimumCents: 500,
      })
      const ctx = await browser.newContext({
        baseURL: TENANTS.alfa.url,
        storageState: storageState("alfa", board.cookie!),
        viewport: { width, height: width < 500 ? 844 : 900 },
        locale: "en-GB",
      })
      const page = await ctx.newPage()
      await page.goto("/admin/settings/billing")
      const card = page.getByTestId("tab-settings")
      await expect(card).toBeVisible()
      const mode = width < 500 ? "Tab, billed by hand" : "Tab, billed monthly"
      await card.getByRole("radio", { name: mode, exact: true }).check()
      if (width >= 500) {
        await expect(
          card.getByLabel("Billing day", { exact: true })
        ).toBeVisible()
        await card
          .getByRole("radio", { name: "Tab, billed by hand", exact: true })
          .check()
        await expect(
          card.getByLabel("Billing day", { exact: true })
        ).toHaveCount(0)
      }
      await card.getByLabel("Minimum amount per invoice").fill("0,00")
      await page.getByRole("button", { name: "Save" }).click()
      await expect(page.getByText(/saved/i).first()).toBeVisible()
      const saved = await board.get("/settings/billing")
      expect(saved.tabMode).toBe("MANUAL")
      expect(saved.tabMinimumCents).toBe(0)
      await noSideScroll(page)
      await ctx.close()
    })
  }

  test("a paid signup lands on the tab", async () => {
    const start = Date.now() + 2 * 86_400_000
    const activity = await board.post("/activities", {
      title: `E2E tab borrel ${tag}`,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 3_600_000).toISOString(),
      priceCents: PRICE,
      requiresPayment: true,
      visibility: "MEMBERS",
    })
    activityId = activity.id
    await board.post(`/activities/${activityId}/publish`, {})
    const signup = await member.post(`/activities/${activityId}/signups`, {
      guestCount: 0,
    })
    expect(signup.onTab).toBe(true)
    const tab = await member.get("/billing/tab/me")
    expect(tab.totalCents).toBe(PRICE)
    expect(tab.billableCents).toBe(0)
  })

  for (const width of [390, 1280]) {
    test(`member sees the open tab on payments and dashboard (${width}px)`, async ({
      browser,
    }) => {
      const ctx = await browser.newContext({
        baseURL: TENANTS.alfa.url,
        storageState: storageState("alfa", memberCookie),
        viewport: { width, height: width < 500 ? 844 : 900 },
        locale: "en-GB",
      })
      const page = await ctx.newPage()
      await page.goto("/payments")
      const card = page.getByTestId("open-tab")
      await expect(card).toBeVisible()
      await expect(card.getByText("Open tab")).toBeVisible()
      await expect(card.getByText(`E2E tab borrel ${tag}`)).toBeVisible()
      await expect(card.getByTestId("open-tab-total")).toHaveText(/7[.,]50/)
      await expect(card.getByText("After the activity")).toBeVisible()
      await expect(
        card.getByText("The board decides when to bill")
      ).toBeVisible()
      await noSideScroll(page)

      await page.goto("/")
      await expect(page.getByTestId("open-tab")).toBeVisible()
      await noSideScroll(page)

      await page.goto(`/activities/${activityId}`)
      await expect(page.getByText(/You're in/).first()).toBeVisible()
      await ctx.close()
    })
  }

  test("treasurer previews and bills the tab (390px), then sees the run (1280px)", async ({
    browser,
  }) => {
    // Let the activity have taken place, so its cost becomes billable.
    await board.patch(`/activities/${activityId}`, {
      startsAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() - 2 * 86_400_000 + 3_600_000).toISOString(),
    })
    expect((await member.get("/billing/tab/me")).billableCents).toBe(PRICE)

    const phone = await browser.newContext({
      baseURL: TENANTS.alfa.url,
      storageState: storageState("alfa", board.cookie!),
      viewport: { width: 390, height: 844 },
      locale: "en-GB",
    })
    const page = await phone.newPage()
    await page.goto("/admin/finance/tab")
    await expect(
      page.getByRole("heading", { name: "Activity tab", level: 1 })
    ).toBeVisible()
    await expect(page.getByText(`Tab${tag}`).first()).toBeVisible()
    await noSideScroll(page)

    // Per activity: who owes for it.
    await page.getByRole("tab", { name: "Per activity" }).click()
    await page.getByText(`E2E tab borrel ${tag}`).first().click()
    await expect(page.getByRole("dialog").getByText("On the tab")).toBeVisible()
    await page.keyboard.press("Escape")
    await page.getByRole("tab", { name: "Per member" }).click()

    const billNow = page.getByTestId("tab-bill-now")
    await billNow.getByRole("button", { name: "Preview" }).click()
    const plan = page.getByTestId("tab-plan")
    await expect(plan).toBeVisible()
    await expect(plan.getByText(`Tab${tag}`)).toBeVisible()
    await noSideScroll(page)
    await plan.getByRole("button", { name: /^Bill \d+ members?$/ }).click()
    const confirm = page.getByRole("alertdialog")
    await expect(confirm.getByText("Bill the tab now?")).toBeVisible()
    await confirm.getByRole("button", { name: /^Bill \d+ members?$/ }).click()
    await expect(
      page.getByTestId("tab-run-progress").getByText("Tab billed")
    ).toBeVisible({ timeout: 60_000 })
    await phone.close()

    // The member's tab is empty; the roll-up invoice is labelled as the activity tab.
    expect((await member.get("/billing/tab/me")).totalCents).toBe(0)
    const invoices = await member.get(`/billing/invoices/me?limit=10`)
    const tabInvoice = (invoices.items as any[]).find((i) => i.source === "TAB")
    expect(tabInvoice?.totalCents).toBe(PRICE)

    const desk = await browser.newContext({
      baseURL: TENANTS.alfa.url,
      storageState: storageState("alfa", board.cookie!),
      viewport: { width: 1280, height: 900 },
      locale: "en-GB",
      acceptDownloads: true,
    })
    const wide = await desk.newPage()
    await wide.goto("/admin/finance/tab")
    await expect(
      wide.getByRole("heading", { name: "Earlier tab runs" })
    ).toBeVisible()
    await expect(wide.getByText("Completed").first()).toBeVisible()

    // Journal download on the finance overview.
    await wide.goto("/admin/finance")
    const journal = wide.getByTestId("journal-download")
    await expect(journal).toBeVisible()
    const [download] = await Promise.all([
      wide.waitForEvent("download"),
      journal.getByRole("button", { name: "Download CSV" }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(/\.csv$/)
    await desk.close()

    // The member sees the invoice tagged as the activity tab.
    const mctx = await browser.newContext({
      baseURL: TENANTS.alfa.url,
      storageState: storageState("alfa", memberCookie),
      viewport: { width: 390, height: 844 },
      locale: "en-GB",
    })
    const mpage = await mctx.newPage()
    await mpage.goto("/payments")
    await expect(mpage.getByText("Activity tab").first()).toBeVisible()
    await noSideScroll(mpage)
    await mctx.close()
    void memberId
  })
})
