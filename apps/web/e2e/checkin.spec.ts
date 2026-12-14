import fs from "node:fs"
import path from "node:path"
import { test, expect } from "./fixtures"
import { apiAs, type Api } from "./helpers/api"
import { findMember, uniq } from "./helpers/data"
import type { Page } from "@playwright/test"

/**
 * QR check-in, end to end on the demo association: the member's ticket (own
 * page and the signed-out `/ticket/:token`), and the door scanner at phone and
 * desktop width. Headless Chromium has no camera, so codes go in through the
 * "type code" fallback, which posts to the same scan endpoint as the camera.
 */
const tag = uniq("ci")
const title = `E2E Deur ${tag}`
const HOUR = 3_600_000
const shots =
  process.env.E2E_SHOTS ?? path.join(import.meta.dirname, ".results", "checkin")

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true)
}

async function typeCode(page: Page, code: string) {
  await page.getByRole("button", { name: "Code typen" }).click()
  await page.getByLabel("Code of ticketlink").fill(code)
  await page.getByRole("button", { name: "Inchecken", exact: true }).click()
}

/** Closes the result; a plain green for one person may already have closed itself. */
async function nextScan(page: Page) {
  const next = page.getByRole("button", { name: "Volgende" })
  if (await next.isVisible().catch(() => false))
    await next.click().catch(() => undefined)
  await expect(page.getByTestId("scan-result")).toHaveCount(0)
}

test.describe.serial("QR check-in", () => {
  let board: Api
  let activityId = ""
  const tickets: Record<string, string> = {}
  const names: Record<
    string,
    { first: string; last: string; display: string }
  > = {}

  test.beforeAll(async () => {
    fs.mkdirSync(shots, { recursive: true })
    board = await apiAs("board")
    const start = new Date(Date.now() + HOUR)
    const created = await board.post("/activities", {
      title,
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 2 * HOUR).toISOString(),
      locationName: "Sporthal De Vrijheid",
      visibility: "MEMBERS",
    })
    activityId = created.id
    await board.post(`/activities/${activityId}/publish`, {})

    // lid0 brings a guest (party of two), lid1 and lid2 come alone.
    for (const [key, guestCount] of [
      ["member", 1],
      ["member2", 0],
      ["member3", 0],
    ] as const) {
      const api = await apiAs(key)
      await api.post(`/activities/${activityId}/signups`, { guestCount })
      const mine = await api.get(`/checkin/tickets/me?activityId=${activityId}`)
      tickets[key] = mine.items[0].url
    }
    for (const [key, email] of [
      ["member", "lid0@demo.test"],
      ["member2", "lid1@demo.test"],
      ["walkin", "lid3@demo.test"],
    ] as const) {
      const m = await findMember(board, email)
      names[key] = {
        first: m.preferredName || m.firstName,
        last: m.lastName,
        display: [m.preferredName || m.firstName, m.namePrefix, m.lastName]
          .filter(Boolean)
          .join(" "),
      }
    }
  })

  test.afterAll(async () => {
    if (activityId)
      await board.call("POST", `/activities/${activityId}/cancel`, {
        reason: "e2e cleanup",
      })
  })

  for (const width of [390, 1280]) {
    test(`signed-out ticket page shows first name only and the QR at ${width}px`, async ({
      anon,
    }) => {
      const { page, errors } = await anon("demo", { width })
      await page.goto(new URL(tickets.member!).pathname)
      const holder = page.getByRole("heading", { level: 1 })
      await expect(holder).toHaveText(names.member!.first)
      await expect(
        page.getByText(names.member!.last, { exact: false })
      ).toHaveCount(0)
      await expect(
        page.getByRole("heading", { level: 2, name: title })
      ).toBeVisible()
      await expect(page.getByTestId("ticket-qr")).toBeVisible()
      await expect(page.getByText("Groep van 2")).toBeVisible()
      await page.screenshot({
        path: path.join(shots, `ticket-${width}.png`),
        fullPage: true,
      })
      await noHorizontalScroll(page)

      await page.goto("/ticket/not-a-real-ticket-token-at-all")
      await expect(page.getByText("Ticket niet gevonden")).toBeVisible()
      expect(errors).toEqual([])
    })
  }

  test("member opens the ticket from the activity page and sees it under Tickets", async ({
    as,
  }) => {
    const { page, errors } = await as("member", { width: 390 })
    await page.goto(`/activities/${activityId}`)
    await page.getByRole("button", { name: "Toon ticket" }).click()
    await expect(
      page.getByRole("dialog").getByTestId("ticket-qr")
    ).toBeVisible()
    await page.keyboard.press("Escape")

    await page.goto("/tickets")
    await expect(page.getByText(title)).toBeVisible()
    await noHorizontalScroll(page)
    expect(errors).toEqual([])
  })

  test("navigation: scanner entry for the trainer, not for a plain member", async ({
    as,
  }) => {
    const trainer = await as("trainer")
    await trainer.page.goto("/agenda")
    await expect(
      trainer.page.getByRole("link", { name: "Tickets scannen" })
    ).toBeVisible()

    const member = await as("member")
    await member.page.goto("/agenda")
    await expect(
      member.page.getByRole("link", { name: "Tickets", exact: true })
    ).toBeVisible()
    await expect(
      member.page.getByRole("link", { name: "Tickets scannen" })
    ).toHaveCount(0)

    // The API decides: the member gets an honest "not yours" instead of a scanner.
    await member.page.goto(`/scan/${activityId}`)
    await expect(
      member.page.getByText("Je kunt hier niet inchecken")
    ).toBeVisible()
  })

  test("trainer runs the door at 390px: scan, correct, repeat, invalid, by name, guests, undo", async ({
    as,
  }) => {
    const { page, errors } = await as("trainer", { width: 390 })
    await page.goto("/scan")
    // One activity in reach goes straight in; several show a list.
    const link = page.getByRole("link", { name: new RegExp(title) })
    if (await link.isVisible().catch(() => false)) await link.click()
    await page.waitForURL(`**/scan/${activityId}`)
    await expect(
      page.getByRole("heading", { level: 1, name: title })
    ).toBeVisible()
    await expect(page.getByTestId("inside-count")).toHaveText("0")

    // QR (typed): the party of two is in, then one turns out not to have come.
    await typeCode(page, tickets.member!)
    const result = page.getByTestId("scan-result")
    await expect(result).toHaveAttribute("data-outcome", "CHECKED_IN")
    await expect(result.getByTestId("scan-result-name")).toHaveText(
      names.member!.display
    )
    await expect(result.getByTestId("party-count")).toHaveText("2/2")
    await page.screenshot({ path: path.join(shots, "result-390.png") })
    await result.getByRole("button", { name: "Eén minder" }).click()
    await expect(result.getByTestId("party-count")).toHaveText("1/2")
    await noHorizontalScroll(page)
    await nextScan(page)
    await expect(page.getByTestId("inside-count")).toHaveText("1")

    // The same ticket again: amber, already inside.
    await typeCode(page, tickets.member!)
    await expect(result).toHaveAttribute("data-outcome", "ALREADY_CHECKED_IN")
    await expect(result).toHaveAttribute("data-tone", "warning")
    await nextScan(page)

    // Rubbish: red.
    await typeCode(page, "this-is-not-a-ticket-code")
    await expect(result).toHaveAttribute("data-outcome", "INVALID_CODE")
    await expect(result).toHaveAttribute("data-tone", "error")
    await nextScan(page)

    // No phone: found by name.
    await page.getByRole("button", { name: "Op naam" }).click()
    await page
      .getByRole("searchbox", { name: "Zoek een naam" })
      .fill(names.member2!.last)
    const hit = page
      .getByTestId("manual-hit")
      .filter({ hasText: names.member2!.display })
    await hit.getByRole("button", { name: "Inchecken" }).click()
    await expect(result).toHaveAttribute("data-outcome", "CHECKED_IN")
    await nextScan(page)
    await expect(page.getByTestId("inside-count")).toHaveText("2")

    // A friend without a ticket.
    await page.getByRole("button", { name: "Gast erbij" }).click()
    await expect(page.getByTestId("walk-in-guests")).toHaveText("1")
    await expect(page.getByTestId("inside-count")).toHaveText("3")

    // Undo the name check-in from the recent list.
    await page
      .getByRole("button", { name: new RegExp(names.member2!.display) })
      .click()
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Check-in ongedaan maken" })
      .click()
    await expect(
      page.getByText(`Check-in van ${names.member2!.display} ongedaan gemaakt.`)
    ).toBeVisible()
    await expect(page.getByTestId("inside-count")).toHaveText("2")
    await noHorizontalScroll(page)
    await page.screenshot({
      path: path.join(shots, "scanner-390.png"),
      fullPage: true,
    })

    const summary = await board.get(`/checkin/activities/${activityId}`)
    expect(summary.totals.arrivedPeople).toBe(1)
    expect(summary.totals.walkInGuests).toBe(1)
    expect(errors).toEqual([])
  })

  test("offline scans are saved, counted and sent when the connection is back", async ({
    as,
  }) => {
    const { page, ctx, errors } = await as("trainer", { width: 390 })
    await page.goto(`/scan/${activityId}`)
    await expect(page.getByTestId("inside-count")).toHaveText("2")

    await ctx.setOffline(true)
    await typeCode(page, tickets.member3!)
    const result = page.getByTestId("scan-result")
    await expect(result).toHaveAttribute("data-outcome", "queued")
    await nextScan(page)
    await expect(page.getByTestId("queue-status")).toContainText("1 bewaard")

    await ctx.setOffline(false)
    await expect(page.getByTestId("queue-status")).toHaveCount(0, {
      timeout: 40_000,
    })
    await expect(page.getByText(/Verstuurd: .* – Welkom!/)).toBeVisible()
    await expect(page.getByTestId("inside-count")).toHaveText("3")
    // Network failures while offline are expected console noise.
    expect(
      errors.filter(
        (e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::/.test(e)
      )
    ).toEqual([])
  })

  test("desktop 1280px: walk-in by name, undone from the recent list; run page counter links to the scanner", async ({
    as,
  }) => {
    const { page, errors } = await as("board", { width: 1280 })
    await page.goto(`/admin/activities/${activityId}`)
    const live = page.getByTestId("live-checkin")
    await expect(live).toBeVisible()
    await expect(live.getByTestId("inside-count")).toHaveText("3")
    await live.getByText("Tickets scannen").click()
    await page.waitForURL(`**/scan/${activityId}`)

    await page.getByRole("button", { name: "Op naam" }).click()
    await page
      .getByRole("searchbox", { name: "Zoek een naam" })
      .fill(names.walkin!.last)
    const hit = page
      .getByTestId("manual-hit")
      .filter({ hasText: names.walkin!.display })
    await expect(hit.getByText("Niet aangemeld")).toBeVisible()
    await hit.getByRole("button", { name: "Aan de deur" }).click()
    await hit.getByRole("button", { name: "Toevoegen en inchecken" }).click()
    const result = page.getByTestId("scan-result")
    await expect(result).toHaveAttribute("data-outcome", "CHECKED_IN")
    await expect(page.getByTestId("inside-count")).toHaveText("4")
    await nextScan(page)
    await page
      .getByRole("button", {
        name: new RegExp(`${names.walkin!.display}.*Aan de deur`),
      })
      .click()
    await expect(page.getByRole("dialog")).toContainText(
      "aanmelding en een eventuele betaling"
    )
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Check-in ongedaan maken" })
      .click()
    await expect(page.getByTestId("inside-count")).toHaveText("3")
    await noHorizontalScroll(page)
    expect(errors).toEqual([])
  })
})
