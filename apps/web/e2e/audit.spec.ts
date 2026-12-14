import { test, expect } from "./fixtures"
import { findMember, uniq } from "./helpers/data"
import { PERSONAS } from "./helpers/env"

/** The audit log reads as sentences, not codes; the raw code stays in the detail sheet. */
test("audit log shows readable actions and entity types", async ({
  as,
  api,
}) => {
  // A fresh `db:seed` has no Member rows in the log, so make one rather than rely on earlier specs.
  const board = await api("board")
  const member = await findMember(board, PERSONAS.member.email)
  expect(member, `${PERSONAS.member.email} is seeded`).toBeTruthy()
  await board.patch(`/members/${member.id}`, {
    internalNotes: `E2E audit ${uniq("audit")}`,
  })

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
