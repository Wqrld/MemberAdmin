import path from "node:path"
import { test, expect } from "./fixtures"

const shots = path.join(import.meta.dirname, ".results", "privacy-mode")

/**
 * Privacy mode (docs/privacy-mode.md) on a phone: the board turns it on through
 * the confirmation, and a member no longer sees who is on a committee.
 */
test.describe("Privacy mode", () => {
  test.afterAll(async ({ api }) => {
    // The demo association is shared: leave it off.
    await (
      await api("board")
    ).put("/settings/privacy", { enabled: false, confirm: true })
  })

  test("board turns it on at 390 px and members stop seeing committee rosters", async ({
    as,
    api,
  }) => {
    const board = await api("board")
    await board.put("/settings/privacy", { enabled: false, confirm: true })
    const committees = await board.get<{
      items: Array<{ id: string; name: string }>
    }>("/committees")
    const committee =
      committees.items.find((c) => c.name === "Activiteitencommissie") ??
      committees.items[0]!

    // Off: a member sees the chair.
    const member = await as("member", { width: 390 })
    await member.page.goto(`/committees/${committee.id}`)
    await expect(
      member.page.getByText("Marieke", { exact: false })
    ).toBeVisible()

    // The board switches it on, with a confirmation.
    const { page, errors } = await as("board", { width: 390 })
    await page.goto("/admin/settings")
    const card = page.getByTestId("privacy-mode-card")
    await expect(card.getByText("Privacymodus").first()).toBeVisible()
    await card.getByRole("button", { name: "Privacymodus aanzetten" }).click()
    const dialog = page.getByRole("alertdialog")
    await expect(dialog.getByText("Privacymodus aanzetten?")).toBeVisible()
    await page.screenshot({ path: path.join(shots, "390-confirm.png") })
    await dialog.getByRole("button", { name: "Privacymodus aanzetten" }).click()
    await expect(card.getByText("Aan", { exact: true })).toBeVisible()
    await expect(card.getByRole("switch")).toBeChecked()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({
      path: path.join(shots, "390-on.png"),
      fullPage: true,
    })
    expect(
      (await board.get<{ enabled: boolean }>("/settings/privacy")).enabled
    ).toBe(true)

    // On: the member sees a count and the notice, not the names.
    await member.page.reload()
    await expect(
      member.page.getByTestId("committee-members-hidden")
    ).toBeVisible()
    await expect(
      member.page.getByText("Marieke", { exact: false })
    ).toHaveCount(0)
    await member.page.screenshot({
      path: path.join(shots, "390-member-committee.png"),
      fullPage: true,
    })

    // The board itself still sees the roster.
    await page.goto(`/committees/${committee.id}`)
    await expect(page.getByText("Marieke", { exact: false })).toBeVisible()

    expect(errors).toEqual([])
    expect(member.errors).toEqual([])
  })
})
