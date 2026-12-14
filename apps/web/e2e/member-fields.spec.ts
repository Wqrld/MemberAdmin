import path from "node:path"
import { DEFAULT_FIELD_POLICY } from "@memberadmin/contracts"
import { test, expect } from "./fixtures"

const shots = path.join(import.meta.dirname, ".results", "member-fields")

test.describe("Field policy (Gegevens die we vragen)", () => {
  test.afterAll(async ({ api }) => {
    // The demo association is shared: put the defaults back.
    await (
      await api("board")
    ).put("/settings/member-fields", { fields: DEFAULT_FIELD_POLICY })
  })

  test("board changes what is asked and the sign-up form follows", async ({
    as,
    anon,
    api,
  }) => {
    await (
      await api("board")
    ).put("/settings/member-fields", { fields: DEFAULT_FIELD_POLICY })
    const { page, errors } = await as("board")
    await page.goto("/admin/settings/member-fields")
    await expect(
      page.getByRole("heading", { level: 1, name: "Gegevens die we vragen" })
    ).toBeVisible()
    await page.screenshot({
      path: path.join(shots, "1280-initial.png"),
      fullPage: true,
    })

    const radio = (group: string, state: string) =>
      page
        .getByRole("radiogroup", { name: group })
        .getByRole("radio", { name: state })
    await radio("Telefoon", "Verplicht").click()
    await radio("Adres", "Optioneel").click()
    await radio("Geboortedatum", "Niet vragen").click()
    // Switching a field off warns about values that are kept; nobody has a date of birth in a fresh demo, so only a count line.
    await expect(page.getByText("3 wijzigingen")).toBeVisible()
    await page.screenshot({
      path: path.join(shots, "1280-changed.png"),
      fullPage: true,
    })

    await page.getByRole("button", { name: "Opslaan" }).click()
    await expect(page.getByText("Opgeslagen").first()).toBeVisible()
    // Saved: the change counter is back to zero (the page's intro sentence also says "Wijzigingen", so match the counter exactly).
    await expect(page.getByText("3 wijzigingen", { exact: true })).toHaveCount(
      0
    )

    // Public sign-up form, as an anonymous visitor.
    const visitor = await anon("demo")
    await visitor.page.goto("/join/recreatief-lid-worden")
    await expect(visitor.page.locator("#j-addressLine1")).toBeVisible()
    await expect(visitor.page.locator("#j-dateOfBirth")).toHaveCount(0)
    await expect(
      visitor.page.locator('label[for="j-phone"]')
    ).not.toContainText("(optioneel)")
    await expect(visitor.page.locator('label[for="j-city"]')).toContainText(
      "(optioneel)"
    )
    await visitor.page.screenshot({
      path: path.join(shots, "1280-join.png"),
      fullPage: true,
    })

    // Required means required: the form refuses to send without a phone number.
    await visitor.page.fill("#j-firstName", "Test")
    await visitor.page.fill("#j-lastName", "Persoon")
    await visitor.page.fill("#j-email", "veldbeleid@e2e.test")
    await visitor.page
      .getByRole("button", { name: "Aanmelding versturen" })
      .click()
    await expect(visitor.page.locator("#j-phone")).toHaveAttribute(
      "aria-invalid",
      "true"
    )

    expect(errors).toEqual([])
  })

  test("is usable on a phone", async ({ as }) => {
    const { page } = await as("board", { width: 390 })
    await page.goto("/admin/settings/member-fields")
    await expect(
      page.getByRole("heading", { level: 1, name: "Gegevens die we vragen" })
    ).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await page.screenshot({ path: path.join(shots, "390.png"), fullPage: true })
  })
})
