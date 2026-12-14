import { test, expect } from "./fixtures"
import { apiAs, type Api } from "./helpers/api"
import { TENANTS } from "./helpers/env"
import { uniq } from "./helpers/data"

/**
 * Custom domains, from the board's side: add a domain, see the DNS steps, check
 * (DNS is not published, so it stays pending), remove. Runs on the second
 * association so the demo board keeps a clean domain list.
 */
const hostname = `leden-${uniq("d")}.vereniging.nl`

test.describe.serial("Custom domains", () => {
  test.use({ baseURL: TENANTS.alfa.url, locale: "en-GB" })
  let board: Api

  test.beforeAll(async () => {
    board = await apiAs("alfaBoard")
  })
  test.afterAll(async () => {
    const list = await board.get("/tenant/domains")
    for (const d of list.domains as Array<{
      id: string
      hostname: string
      kind: string
    }>) {
      if (d.kind === "CUSTOM" && d.hostname === hostname)
        await board.call("DELETE", `/tenant/domains/${d.id}`)
    }
  })

  for (const width of [1280, 390]) {
    test(`add, check and remove a domain at ${width}px`, async ({ as }) => {
      const { page, errors } = await as("alfaBoard", { width, locale: "en-GB" })
      await page.goto("/admin/settings/domains")
      await expect(
        page.getByRole("heading", { name: "Your own domain" })
      ).toBeVisible()
      await expect(
        page.getByText("Built in", { exact: true }).first()
      ).toBeVisible()

      await page.getByRole("button", { name: "Add domain" }).first().click()
      await page
        .getByLabel("Domain", { exact: true })
        .fill(`https://${hostname.toUpperCase()}/leden`)
      await page.getByRole("button", { name: "Continue" }).click()

      // The card shows the TXT record to publish, and waits for DNS.
      const card = page.locator("li", { hasText: hostname })
      await expect(card.getByText("Waiting for DNS")).toBeVisible()
      await expect(
        card
          .locator("input[value^='memberadmin-verification='], textarea")
          .first()
      ).toBeVisible()
      await expect(
        card
          .getByText(`_memberadmin-challenge.${hostname}`)
          .or(card.locator(`input[value="_memberadmin-challenge.${hostname}"]`))
      ).toBeVisible()

      await card.getByRole("button", { name: "Check now" }).click()
      await expect(
        page
          .getByText(
            /Not ready yet|cannot see the TXT record|could not reach the DNS/
          )
          .first()
      ).toBeVisible()
      await expect(card.getByText("Waiting for DNS")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
      await page.screenshot({
        path: `e2e/.results/domains/pending-${width}.png`,
        fullPage: true,
      })

      await card.getByRole("button", { name: "Remove" }).click()
      await page.getByRole("button", { name: "Remove domain" }).click()
      await expect(page.locator("li", { hasText: hostname })).toHaveCount(0)
      expect(errors).toEqual([])
    })
  }

  test("refuses a domain that cannot be public", async ({ as }) => {
    const { page } = await as("alfaBoard", { locale: "en-GB" })
    await page.goto("/admin/settings/domains")
    await page.getByRole("button", { name: "Add domain" }).first().click()
    await page.getByLabel("Domain", { exact: true }).fill("intranet.localhost")
    await page.getByRole("button", { name: "Continue" }).click()
    await expect(page.getByText(/Enter a domain such as/).last()).toBeVisible()
  })
})
