import { test, expect } from "./fixtures"
import { loginWithMagicLink, storageState, type Api } from "./helpers/api"
import { eraseByEmail, uniq } from "./helpers/data"
import { TENANTS } from "./helpers/env"
import { getHeaders, getMail, linksOf, waitForMail } from "./helpers/mail"

const tag = uniq("mail")
const subject = `E2E mailing ${tag}`
const people = [1, 2].map((n) => ({
  email: `e2e-mail${n}-${tag}@e2e.test`.toLowerCase(),
  first: `Mailer${n}`,
  last: `Camp${tag}`,
  id: "",
}))

test.describe.serial("Email campaigns", () => {
  let board: Api
  let filterId = ""
  let campaignId = ""
  let unsubscribeLink = ""

  test.beforeAll(async ({ api }) => {
    board = await api("board")
    for (const p of people) {
      p.id = (
        await board.post("/members", {
          firstName: p.first,
          lastName: p.last,
          email: p.email,
          status: "ACTIVE",
        })
      ).id
    }
    const f = await board.post("/saved-filters", {
      name: `E2E mail ${tag}`,
      definition: { field: "q", op: "contains", value: tag },
      shared: true,
    })
    filterId = f.id
  })

  test.afterAll(async () => {
    const sup = await board.get("/email/suppressions?limit=100")
    for (const s of (sup.items ?? sup) as any[])
      if (people.some((p) => p.email === s.email))
        await board.call("DELETE", `/email/suppressions/${s.id}`)
    if (filterId) await board.call("DELETE", `/saved-filters/${filterId}`)
    for (const p of people) await eraseByEmail(board, p.email)
  })

  test("campaign to a saved filter reaches both recipients with List-Unsubscribe headers", async ({
    as,
  }) => {
    const { page, errors } = await as("board")
    const since = Date.now()
    await page.goto("/admin/campaigns/new")
    await page.locator("#c-subject").fill(subject)
    await page
      .locator("#c-body")
      .fill("Hello {{first_name}},\n\nThis is an end-to-end test mailing.")
    await page
      .locator("#audience-saved")
      .selectOption({ label: `E2E mail ${tag}` })
    await page.getByRole("button", { name: "Nu versturen" }).click()
    await expect(page.getByText("Dit mailt nu 2 leden")).toBeVisible()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Nu versturen" })
      .click()
    await expect(
      page.getByText("Campagne verstuurd naar 2 leden")
    ).toBeVisible()

    for (const p of people) {
      const msg = await waitForMail(p.email, {
        since,
        subject: new RegExp(tag),
      })
      const headers = await getHeaders(msg.ID)
      const lu = headers["List-Unsubscribe"]?.[0] ?? ""
      expect(lu).toMatch(/<https?:\/\//)
      expect(headers["List-Unsubscribe-Post"]?.[0]).toContain("One-Click")
      const mail = await getMail(msg.ID)
      expect(mail.Text).toContain(`Hello ${p.first}`)
      if (p === people[0])
        unsubscribeLink =
          linksOf(mail).find((l) => l.includes("unsubscribe")) ?? ""
    }
    expect(unsubscribeLink).toBeTruthy()
    expect(errors).toEqual([])
  })

  test("unsubscribe link works; the address is suppressed and no longer mailed", async ({
    anon,
  }) => {
    const { page, errors } = await anon()
    // The mail links to the API's own unsubscribe page (server-rendered HTML).
    const url = new URL(unsubscribeLink)
    await page.goto(`${TENANTS.demo.url}${url.pathname}${url.search}`)
    await page.getByRole("button", { name: /Afmelden|Unsubscribe/i }).click()
    await expect(page.getByText(/afgemeld|unsubscribed/i).first()).toBeVisible()

    await expect
      .poll(async () =>
        (
          ((await board.get("/email/suppressions?limit=100")).items ??
            []) as any[]
        ).some((s) => s.email === people[0]!.email)
      )
      .toBe(true)

    // A second campaign skips the unsubscribed address.
    const since = Date.now()
    const c = await board.post("/campaigns", {
      subject: `${subject} second`,
      bodyHtml: "<p>Second</p>",
      audience: { savedFilterId: filterId },
    })
    campaignId = c.id
    const sent = await board.post(`/campaigns/${campaignId}/send`, {})
    expect(sent.recipientCount ?? sent.sent ?? 1).toBeLessThanOrEqual(1)
    await waitForMail(people[1]!.email, { since, subject: /second/ })
    await new Promise((r) => setTimeout(r, 3000))
    const res = await fetch(
      `http://127.0.0.1:58025/api/v1/search?query=${encodeURIComponent(`to:${people[0]!.email} subject:second`)}`
    )
    expect(((await res.json()) as any).messages_count).toBe(0)
    expect(errors).toEqual([])
  })

  test("re-subscribing from the profile lifts the block", async ({
    browser,
  }) => {
    const cookie = await loginWithMagicLink("demo", people[0]!.email)
    const ctx = await browser.newContext({
      baseURL: TENANTS.demo.url,
      storageState: storageState("demo", cookie),
      locale: "nl-NL",
    })
    const page = await ctx.newPage()
    await page.goto("/profile/notifications")
    const sw = page.getByRole("switch").first()
    await expect(sw).toHaveAttribute("aria-checked", "false")
    await sw.click()
    await expect(sw).toHaveAttribute("aria-checked", "true")
    await expect
      .poll(async () =>
        (
          ((await board.get("/email/suppressions?limit=100")).items ??
            []) as any[]
        ).some((s) => s.email === people[0]!.email)
      )
      .toBe(false)
    await ctx.close()
  })
})
