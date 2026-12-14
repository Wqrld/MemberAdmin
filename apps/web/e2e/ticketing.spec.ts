import { test, expect } from "./fixtures"
import { apiAs, type Api } from "./helpers/api"
import { uniq } from "./helpers/data"
import { hfetch } from "./helpers/http"
import { MAILPIT } from "./helpers/env"

/**
 * Public ticketing (docs/public-ticketing.md): an anonymous buyer on a phone
 * (390 px) buys tickets on the activity page, pays at the fake Mollie
 * (`scripts/fake-mollie.ts`, port 58080; API started with
 * MOLLIE_API_BASE=http://127.0.0.1:58080/v2 and
 * MOLLIE_WEBHOOK_URL=http://127.0.0.1:3000/webhooks/mollie), lands on the
 * ticket page with the QR code and gets it by email. The board sees the sale
 * and refunds it.
 */
const FAKE = process.env.FAKE_MOLLIE_URL ?? "http://127.0.0.1:58080"
const tag = uniq("tix")

async function mailsTo(address: string) {
  const r = await (
    await hfetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}&limit=20`
    )
  ).json()
  return (r.messages ?? []) as { Subject: string }[]
}

test.describe.serial("public ticketing", () => {
  let board: Api
  let activityId = ""
  const buyer = `buyer-${tag}@e2e.test`.toLowerCase()

  test.beforeAll(async () => {
    const f = await hfetch(`${FAKE}/__fake/state`).catch(() => null)
    if (!f?.ok) throw new Error("fake Mollie not running on " + FAKE)
    board = await apiAs("board")
    const start = new Date(Date.now() + 10 * 86_400_000)
    start.setUTCHours(18, 0, 0, 0)
    const activity = await board.post("/activities", {
      title: `Concert ${tag}`,
      description: "An evening of music, open to everyone.",
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 3 * 3_600_000).toISOString(),
      timezone: "Europe/Amsterdam",
      locationName: "Theaterzaal",
      capacity: 120,
      visibility: "PUBLIC",
    })
    activityId = activity.id
    await board.post(`/activities/${activityId}/publish`)
    await board.post(`/tickets/admin/activities/${activityId}/types`, {
      name: "Niet-lid",
      priceCents: 1250,
      quota: 80,
    })
    await board.post(`/tickets/admin/activities/${activityId}/types`, {
      name: "Student",
      description: "Laat je studentenkaart zien bij de deur",
      priceCents: 750,
    })
  })

  test.afterAll(async () => {
    if (activityId)
      await board
        .post(`/activities/${activityId}/cancel`, {
          reason: "e2e clean-up",
          notifyParticipants: false,
        })
        .catch(() => undefined)
  })

  test("anonymous buyer pays by iDEAL at 390 px and gets a QR ticket", async ({
    anon,
  }) => {
    const { page, errors } = await anon("demo", { width: 390 })
    await page.goto(`/activities/${activityId}`)
    const card = page.getByTestId("ticket-checkout")
    await expect(card).toBeVisible()

    await card.getByRole("radio", { name: /Student/ }).click()
    await card.getByRole("button", { name: /meer|more/i }).click()
    await expect(card.getByTestId("ticket-quantity")).toHaveText("2")
    await expect(card.getByTestId("ticket-total")).toContainText("15,00")
    await card.getByLabel(/naam|name/i).fill("Sanne de Vries")
    await card.getByLabel(/e-mail/i).fill(buyer)

    // Nothing may stick out sideways on a phone.
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await page.screenshot({
      path: "e2e/.results/ticketing/checkout-390.png",
      fullPage: true,
    })

    await card.getByRole("button", { name: /betaal|pay/i }).click()
    await page.waitForURL(/\/checkout\/tr_/, { timeout: 30_000 })
    await expect(page.getByTestId("amount")).toContainText("15.00")
    // Mollie never sees who bought.
    await expect(page.getByTestId("description")).not.toContainText("Sanne")
    await page.getByTestId("paid").click()

    await page.waitForURL(/\/tickets\/[A-Za-z0-9_-]+\?return=1/)
    const ticket = page.getByTestId("ticket-order")
    await expect(ticket).toHaveAttribute("data-status", "PAID", {
      timeout: 20_000,
    })
    await expect(ticket.getByRole("heading", { name: "Sanne" })).toBeVisible()
    await expect(page.getByTestId("ticket-qr")).toBeVisible()
    await expect(ticket).toContainText("2 × Student")
    await page.screenshot({
      path: "e2e/.results/ticketing/ticket-390.png",
      fullPage: true,
    })

    // The ticket mail arrives (worker), Dutch like the page the buyer used.
    await expect
      .poll(
        async () => (await mailsTo(buyer)).map((m) => m.Subject).join("|"),
        { timeout: 30_000 }
      )
      .toMatch(/kaartjes/i)
    expect(errors).toEqual([])
  })

  test("a failed payment keeps the seats and offers a retry", async ({
    anon,
  }) => {
    const { page } = await anon("demo", { width: 390 })
    await page.goto(`/activities/${activityId}`)
    const card = page.getByTestId("ticket-checkout")
    await card.getByRole("radio", { name: /Niet-lid/ }).click()
    await card.getByLabel(/naam|name/i).fill("Joost Klein")
    await card
      .getByLabel(/e-mail/i)
      .fill(`failed-${tag}@e2e.test`.toLowerCase())
    await card.getByRole("button", { name: /betaal|pay/i }).click()
    await page.waitForURL(/\/checkout\/tr_/, { timeout: 30_000 })
    await page.getByTestId("failed").click()
    await page.waitForURL(/\/tickets\//)
    const ticket = page.getByTestId("ticket-order")
    await expect(ticket).toHaveAttribute("data-status", "PENDING")
    const retry = page.getByRole("button", {
      name: /opnieuw betalen|pay again/i,
    })
    await expect(retry).toBeVisible({ timeout: 20_000 })
    await retry.click()
    await page.waitForURL(/\/checkout\/tr_/)
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/tickets\//)
    await expect(page.getByTestId("ticket-order")).toHaveAttribute(
      "data-status",
      "PAID",
      {
        timeout: 20_000,
      }
    )
  })

  test("the board sees the sales and refunds an order", async ({ as }) => {
    const sales = await board.get(
      `/tickets/admin/activities/${activityId}/sales`
    )
    expect(sales.totals.soldTickets).toBe(3)
    expect(sales.totals.grossCents).toBe(1500 + 1250)

    const { page } = await as("board", { width: 390 })
    await page.goto(`/admin/activities/${activityId}/tickets`)
    await expect(page.getByTestId("sales-sold")).toHaveText("3")
    const order = page
      .getByTestId("sales-order")
      .filter({ hasText: "Joost Klein" })
    await order.getByRole("button", { name: /terugbetalen|refund/i }).click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /terugbetalen|refund/i })
      .click()
    await expect(order).toContainText(
      /geannuleerd|cancelled|terugbetal|refund/i,
      { timeout: 15_000 }
    )
    await page.screenshot({
      path: "e2e/.results/ticketing/sales-390.png",
      fullPage: true,
    })

    const after = await board.get(
      `/tickets/admin/activities/${activityId}/sales`
    )
    expect(after.totals.soldTickets).toBe(2)
    expect(after.totals.refundedCents).toBe(1250)
  })
})
