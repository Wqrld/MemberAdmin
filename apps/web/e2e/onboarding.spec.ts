import fs from "node:fs"
import path from "node:path"
import { test, expect } from "@playwright/test"
import { getMail, linkMatching, waitForMail } from "./helpers/mail"
import { RUN, WEB_PORT } from "./helpers/env"

/**
 * A brand-new association: provision via /start, sign in through the magic link
 * and work the first-run checklist. Screenshots land in e2e/.results/onboarding.
 */
const slug = `setup-${RUN}`
const owner = `owner@${slug}.test`
const t = (p: string) => `http://${slug}.localhost:${WEB_PORT}${p}`
const shots = path.join(process.cwd(), "e2e", ".results", "onboarding")

test("setup checklist on a freshly provisioned association", async ({
  browser,
}) => {
  fs.mkdirSync(shots, { recursive: true })
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "nl-NL",
    baseURL: `http://localhost:${WEB_PORT}`,
  })
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))

  const since = Date.now()
  await page.goto("/start")
  await page.fill("#s-name", `Setup Vereniging ${RUN}`)
  await page.fill("#s-slug", slug)
  await page.fill("#s-contact", `info@${slug}.test`)
  await page.fill("#s-first", "Sanne")
  await page.fill("#s-last", "Bestuur")
  await page.fill("#s-owner", owner)
  await page.locator("button[type=submit]").click()

  const mail = await getMail((await waitForMail(owner, { since })).ID)
  const link = linkMatching(mail, "/auth/callback")
  await page.goto(link)
  await page.waitForLoadState("networkidle")
  await expect(page).toHaveURL(new RegExp(`${slug}\\.localhost`))
  await page.goto(t("/admin"))

  const checklist = page.getByTestId("setup-checklist")
  await expect(checklist).toBeVisible()
  await expect(
    page.getByText("Welkom! Laten we je vereniging inrichten")
  ).toBeVisible()
  await expect(page.getByTestId("setup-progress-text")).toHaveText(
    "0 van 9 stappen gedaan"
  )
  await page.screenshot({
    path: path.join(shots, "checklist-1280.png"),
    fullPage: true,
  })

  // Branding: change the primary colour.
  await page.getByTestId("setup-step-branding").locator("a").first().click()
  await expect(page).toHaveURL(/\/admin\/settings\/branding/)
  await page.fill("#b-primaryColor", "#16a34a")
  await page.getByRole("button", { name: "Wijzigingen opslaan" }).click()
  await expect(page.getByText("Alles is opgeslagen")).toBeVisible()

  // A membership type.
  await page.goto(t("/admin/finance/tiers"))
  await page.getByRole("button", { name: "Type toevoegen" }).first().click()
  await page.fill("#tier-name", "Lid")
  await page.fill("#tier-price", "25")
  await page.getByRole("button", { name: "Opslaan" }).click()
  await expect(page.getByText("€ 25,00").first()).toBeVisible()

  await page.goto(t("/admin"))
  await expect(page.getByTestId("setup-progress-text")).toHaveText(
    "2 van 9 stappen gedaan"
  )
  await expect(page.getByTestId("setup-step-branding")).toHaveAttribute(
    "data-state",
    "done"
  )
  await expect(page.getByTestId("setup-step-tiers")).toHaveAttribute(
    "data-state",
    "done"
  )
  await expect(
    page.getByText("Welkom! Laten we je vereniging inrichten")
  ).toHaveCount(0)

  // Skip the import ("start fresh"): counts as handled.
  await page
    .getByTestId("setup-step-import")
    .getByRole("button", { name: "Begin met een schone lei" })
    .click()
  await expect(page.getByTestId("setup-progress-text")).toHaveText(
    "3 van 9 stappen gedaan"
  )
  await page.screenshot({
    path: path.join(shots, "checklist-progress-1280.png"),
    fullPage: true,
  })

  // Hide, then reopen from the menu.
  await page.getByRole("button", { name: "Checklist verbergen" }).click()
  await expect(checklist).toHaveCount(0)
  await page.goto(t("/admin/setup"))
  await expect(page.getByTestId("setup-checklist")).toBeVisible()
  await page.getByRole("button", { name: "Toon op overzicht" }).click()
  await page.goto(t("/admin"))
  await expect(page.getByTestId("setup-checklist")).toBeVisible()

  // Mobile.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByTestId("setup-checklist")).toBeVisible()
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({
    path: path.join(shots, "checklist-390.png"),
    fullPage: true,
  })

  expect(errors).toEqual([])
  await ctx.close()
})
