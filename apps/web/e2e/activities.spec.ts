import { test, expect } from "./fixtures"
import { uniq } from "./helpers/data"
import type { Api } from "./helpers/api"

const tag = uniq("act")
const title = `E2E Training ${tag}`

/** `YYYY-MM-DDTHH:mm` for a datetime-local input, `days` from now at the given hour. */
function local(days: number, hour: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(hour)}:00`
}

test.describe.serial("Activities", () => {
  let board: Api
  let activityId = ""

  test.beforeAll(async ({ api }) => {
    board = await api("board")
  })
  test.afterAll(async () => {
    if (activityId)
      await board.call("POST", `/activities/${activityId}/cancel`, {
        reason: "e2e cleanup",
      })
  })

  test("board creates and publishes an activity with capacity 1", async ({
    as,
  }) => {
    const { page, errors } = await as("board")
    await page.goto("/admin/activities/new")
    await page.locator("#a-title").fill(title)
    await page.locator("#a-starts").fill(local(3, 19))
    await page.locator("#a-ends").fill(local(3, 20))
    await page.locator("#a-loc").fill("Sporthal Test")
    await page.locator("#a-capacity").fill("1")
    // Waitlist on (default may already be on): make sure.
    const waitlist = page.getByRole("switch", { name: "Wachtlijst" })
    if ((await waitlist.getAttribute("aria-checked")) !== "true")
      await waitlist.click()
    await expect(waitlist).toHaveAttribute("aria-checked", "true")
    await page.getByRole("button", { name: "Aanmaken en publiceren" }).click()
    await expect(page.getByText("Aangemaakt en gepubliceerd.")).toBeVisible()

    // The list has no text search: narrow it to the days around the activity (earlier runs leave theirs behind).
    const day = 86_400_000
    const range = `from=${new Date(Date.now() + 2 * day).toISOString()}&to=${new Date(Date.now() + 4 * day).toISOString()}`
    const list = await board.get(`/activities?${range}&limit=100`)
    const act = ((list.items ?? list) as any[]).find((a) => a.title === title)
    expect(act).toBeTruthy()
    activityId = act.id
    expect(act.status).toBe("PUBLISHED")
    expect(act.capacity).toBe(1)
    expect(act.waitlistEnabled).toBe(true)
    expect(errors).toEqual([])
  })

  test("two members sign up: the second lands on the waitlist with a position", async ({
    as,
  }) => {
    const first = await as("member")
    await first.page.goto(`/activities/${activityId}`)
    await first.page
      .getByRole("button", { name: "Aanmelden", exact: true })
      .click()
    await expect(first.page.getByText("Je doet mee").first()).toBeVisible()

    const second = await as("member2")
    await second.page.goto(`/activities/${activityId}`)
    await second.page.getByRole("button", { name: "Op de wachtlijst" }).click()
    await expect(second.page.getByText("Wachtlijst (1)").first()).toBeVisible()
    await second.page.reload()
    await expect(second.page.getByText("Wachtlijst (1)").first()).toBeVisible()
    expect(first.errors).toEqual([])
    expect(second.errors).toEqual([])
  })

  test("trainer marks attendance on the run page at 390px", async ({ as }) => {
    const { page, errors } = await as("trainer", { width: 390 })
    await page.goto(`/admin/activities/${activityId}`)
    await expect(page.getByText(title).first()).toBeVisible()
    // The attendance mode lists the registered member; the waitlisted one is not on the list.
    await page.getByText("Aanwezigheid", { exact: true }).click()
    await page
      .getByRole("button", { name: /aanwezig melden$/ })
      .first()
      .click()
    await page.getByRole("button", { name: /1 wijziging opslaan/ }).click()
    await expect(page.getByText("1 wijziging opgeslagen.")).toBeVisible()
    // No horizontal overflow on the phone viewport.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true)

    const signups = await board.get(`/activities/${activityId}/signups`)
    const rows = (signups.items ?? signups) as any[]
    expect(rows.filter((r) => r.status === "ATTENDED")).toHaveLength(1)
    expect(rows.find((r) => r.status === "WAITLISTED")?.waitlistPosition).toBe(
      1
    )
    expect(errors).toEqual([])
  })
})
