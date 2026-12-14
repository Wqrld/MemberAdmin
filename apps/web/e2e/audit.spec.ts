import { test, expect } from "./fixtures"

/** The audit log reads as sentences, not codes; the raw code stays in the detail sheet. */
test("audit log shows readable actions and entity types", async ({ as }) => {
  const { page, errors } = await as("board")
  await page.goto("/admin/audit")
  await expect(page.getByRole("heading", { name: "Auditlog" })).toBeVisible()
  const first = page.getByRole("row").nth(1)
  await expect(first).toBeVisible()
  // No dotted codes like "member.updated" in the list.
  await expect(
    page.locator("tbody").getByText(/^[a-z_]+\.[a-z_.]+$/)
  ).toHaveCount(0)

  await page.getByLabel("Objecttype").selectOption("Member")
  await expect(page).toHaveURL(/entityType=Member/)
  await expect(page.locator("tbody tr").first()).toContainText("Lid")

  await page.locator("tbody tr").first().click()
  await expect(page.getByRole("dialog").getByText("Actiecode")).toBeVisible()
  expect(errors).toEqual([])
})
