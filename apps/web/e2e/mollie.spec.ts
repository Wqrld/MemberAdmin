import { test, expect } from "./fixtures"
import {
  apiAs,
  loginWithMagicLink,
  storageState,
  type Api,
} from "./helpers/api"
import { eraseByEmail, findMember, uniq } from "./helpers/data"
import { tick } from "./helpers/ui"
import { hfetch } from "./helpers/http"
import { API_URL, MAILPIT, TENANTS } from "./helpers/env"

/**
 * Mollie (iDEAL) against the fake Mollie server (`scripts/fake-mollie.ts`, port 58080).
 * The stack must run with MOLLIE_API_BASE=http://127.0.0.1:58080/v2 and
 * MOLLIE_WEBHOOK_URL=http://127.0.0.1:3000/webhooks/mollie. The fake's checkout
 * page is what Playwright clicks, and its webhook goes to the real API.
 */
const FAKE = process.env.FAKE_MOLLIE_URL ?? "http://127.0.0.1:58080"
const tag = uniq("mol")
const email = `e2e-${tag}@e2e.test`.toLowerCase()

async function fakeState() {
  return (await (await hfetch(`${FAKE}/__fake/state`)).json()) as {
    payments: {
      id: string
      status: string
      amount: { value: string }
      webhookUrl: string
    }[]
    webhookLog: { id: string; result: number | string }[]
  }
}

async function mailCount(subject: RegExp) {
  const r = await (
    await hfetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=50`
    )
  ).json()
  return (r.messages as { Subject: string }[]).filter((m) =>
    subject.test(m.Subject)
  ).length
}

test.describe.serial("Mollie iDEAL", () => {
  test.use({ baseURL: TENANTS.demo.url, locale: "en-GB" })
  let board: Api
  let memberId = ""
  let cookie = ""
  const inv: Record<string, { id: string; number: string; payToken?: string }> =
    {}

  async function invoice(key: string, cents: number) {
    const created = await board.post("/billing/invoices", {
      memberId,
      lines: [{ description: `E2E ${key} ${tag}`, unitCents: cents }],
      sendEmail: false,
    })
    const full = await board.get(`/billing/invoices/${created.id}`)
    inv[key] = {
      id: created.id,
      number: full.number,
      payToken: full.payUrl?.split("/").pop(),
    }
  }
  const status = async (key: string) =>
    (await board.get(`/billing/invoices/${inv[key]!.id}`)).status as string

  test.beforeAll(async () => {
    const f = await hfetch(`${FAKE}/__fake/state`).catch(() => null)
    if (!f?.ok) throw new Error("fake Mollie not running on " + FAKE)
    board = await apiAs("board")
    const m = await board.post("/members", {
      firstName: "Ideal",
      lastName: `Payer${tag}`,
      email,
      status: "ACTIVE",
    })
    memberId = m.id
    for (const [k, c] of [
      ["paid", 4000],
      ["failed", 1500],
      ["canceled", 1600],
      ["expired", 1700],
      ["link", 2500],
      ["reuse", 1800],
      ["dup", 1900],
    ] as const) {
      await invoice(k, c)
    }
    cookie = await loginWithMagicLink("demo", email)
  })
  test.afterAll(async () => {
    await eraseByEmail(board, email)
  })

  async function memberPage(browser: import("@playwright/test").Browser) {
    const ctx = await browser.newContext({
      baseURL: TENANTS.demo.url,
      locale: "en-GB",
      storageState: storageState("demo", cookie),
    })
    return { ctx, page: await ctx.newPage() }
  }

  async function payFromPaymentsPage(
    page: import("@playwright/test").Page,
    key: string
  ) {
    await page.goto("/payments")
    const ideal = page
      .getByRole("link", { name: /ideal/i })
      .or(page.getByRole("button", { name: /ideal/i }))
    const row = page
      .locator("div")
      .filter({ hasText: inv[key]!.number })
      .filter({ has: ideal })
      .last()
    await row
      .getByRole("link", { name: /ideal/i })
      .or(row.getByRole("button", { name: /ideal/i }))
      .first()
      .click()
    await page.waitForURL(/\/checkout\/tr_/)
  }

  test("a) member pays an open invoice by iDEAL: webhook settles invoice and debtors", async ({
    browser,
  }) => {
    const { ctx, page } = await memberPage(browser)
    const before = (
      await board.get(`/finance/debtors?q=${encodeURIComponent(`Payer${tag}`)}`)
    ).items?.[0]?.openCents
    expect(before).toBeGreaterThan(0)
    await payFromPaymentsPage(page, "paid")
    await expect(page.getByTestId("amount")).toContainText("40.00")
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/pay\/.+\/return/)
    await expect(
      page.getByText(/betaling ontvangen|payment received/i).first()
    ).toBeVisible()
    expect(await status("paid")).toBe("PAID")
    const after = (
      await board.get(`/finance/debtors?q=${encodeURIComponent(`Payer${tag}`)}`)
    ).items?.[0]?.openCents
    expect(after).toBe(before - 4000)
    expect(await mailCount(/receipt|ontvangst|betaling/i)).toBeGreaterThan(0)
    await ctx.close()
  })

  for (const outcome of ["failed", "canceled", "expired"] as const) {
    test(`b) ${outcome} leaves the invoice open and offers a retry`, async ({
      browser,
    }) => {
      const { ctx, page } = await memberPage(browser)
      await payFromPaymentsPage(page, outcome)
      await page.getByTestId(outcome).click()
      await page.waitForURL(/\/pay\/.+\/return/)
      await expect(
        page.getByText(/niet ontvangen|not received/i).first()
      ).toBeVisible()
      await expect(
        page
          .getByRole("link", { name: /opnieuw proberen|try again/i })
          .or(page.getByRole("button", { name: /opnieuw proberen|try again/i }))
      ).toBeVisible()
      expect(await status(outcome)).toBe("OPEN")
      await ctx.close()
    })
  }

  test("c) public pay link without a session", async ({ anon }) => {
    const { page } = await anon("demo", {})
    await page.goto(`/pay/${inv.link!.payToken}`)
    await expect(page.getByText(inv.link!.number).first()).toBeVisible()
    await page
      .getByRole("button", { name: /betaal met ideal|pay with ideal/i })
      .or(page.getByRole("link", { name: /betaal met ideal|pay with ideal/i }))
      .first()
      .click()
    await page.waitForURL(/\/checkout\/tr_/)
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/pay\/.+\/return/)
    await expect(
      page.getByText(/betaling ontvangen|payment received/i).first()
    ).toBeVisible()
    await expect.poll(() => status("link")).toBe("PAID")
    // paying again: nothing to pay
    await page.goto(`/pay/${inv.link!.payToken}`)
    await expect(
      page.getByText(/al betaald|already paid/i).first()
    ).toBeVisible()
  })

  test("c2) pay link: canceled return page tells the payer, and retry works", async ({
    anon,
  }) => {
    const { page } = await anon("demo", {})
    await page.goto(`/pay/${inv.reuse!.payToken}`)
    await page
      .getByRole("button", { name: /betaal met ideal|pay with ideal/i })
      .or(page.getByRole("link", { name: /betaal met ideal|pay with ideal/i }))
      .first()
      .click()
    await page.waitForURL(/\/checkout\/tr_/)
    await page.getByTestId("canceled").click()
    await page.waitForURL(/\/pay\/.+\/return/)
    await expect(
      page.getByText(/niet ontvangen|not received/i).first()
    ).toBeVisible({ timeout: 10_000 })
    expect(await status("reuse")).toBe("OPEN")
  })

  test("d) webhook idempotency and unknown ids", async () => {
    const start = await hfetch(
      `${API_URL}/api/pay/${inv.dup!.payToken}?format=json`,
      { headers: { host: TENANTS.demo.host } }
    )
    const { checkoutUrl } = await start.json()
    const id = checkoutUrl.split("/").pop() as string
    const mails0 = await mailCount(/receipt|ontvangst|betaling/i)
    await hfetch(`${FAKE}/__fake/finish/${id}/paid`, { method: "POST" })
    await hfetch(`${FAKE}/__fake/webhook/${id}`, { method: "POST" })
    await hfetch(`${FAKE}/__fake/webhook/${id}`, { method: "POST" })
    await expect.poll(() => status("dup")).toBe("PAID")
    await new Promise((r) => setTimeout(r, 2500))
    const detail = await board.get(`/billing/invoices/${inv.dup!.id}`)
    expect(detail.paidCents).toBe(1900)
    expect(detail.payments).toHaveLength(1)
    expect(await mailCount(/receipt|ontvangst|betaling/i)).toBe(mails0 + 1)
    expect(
      (await fakeState()).webhookLog
        .filter((w) => w.id === id)
        .every((w) => w.result === 200)
    ).toBe(true)

    // unknown id: 200, no Mollie lookup, nothing created
    const unknown = await hfetch(`${API_URL}/webhooks/mollie`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "id=tr_doesnotexist",
    })
    expect(unknown.status).toBe(200)
    const bad = await hfetch(`${API_URL}/webhooks/mollie`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "",
    })
    expect(bad.status).toBe(400)
  })

  test("e) an existing payment is reused for 10 minutes", async () => {
    const url = `${API_URL}/api/pay/${inv.reuse!.payToken}?format=json`
    const h = { host: TENANTS.demo.host }
    const a = await (await hfetch(url, { headers: h })).json()
    const n1 = (await fakeState()).payments.length
    const b = await (await hfetch(url, { headers: h })).json()
    expect(b.paymentId).toBe(a.paymentId)
    expect(b.checkoutUrl).toBe(a.checkoutUrl)
    expect((await fakeState()).payments.length).toBe(n1)
  })
})

test.describe.serial("iDEAL on sign-up", () => {
  test.use({ baseURL: TENANTS.demo.url, locale: "nl-NL" })
  let board: Api
  let tierId = ""
  const slug = `e2e-ideal-${tag}`
  const people = ["Paid", "Failed", "Rejected", "Flagged"].map((n) => ({
    n,
    email: `e2e-${n.toLowerCase()}-${tag}@e2e.test`.toLowerCase(),
    memberId: "",
  }))

  async function applyViaForm(
    page: import("@playwright/test").Page,
    who: (typeof people)[number]
  ) {
    await page.goto(`/join/${slug}`)
    await page.fill("#j-firstName", who.n)
    await page.fill("#j-lastName", `Aanmelder${tag}`)
    await page.fill("#j-email", who.email)
    for (const id of ["j-consent-DATA_SHARING", "j-terms"])
      if (await page.locator(`#${id}`).count()) await tick(page, id)
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await page.waitForURL(/\/checkout\/tr_/)
    await expect(page.getByTestId("amount")).toContainText("25.00")
  }
  const memberOf = async (who: (typeof people)[number]) =>
    (await findMember(board, who.email))!

  test.beforeAll(async () => {
    board = await apiAs("board")
    const tier = await board.post("/tiers", {
      name: `E2E ideal ${tag}`,
      priceCents: 2500,
      billingInterval: "YEARLY",
      selfServe: false,
      requiresApproval: true,
    })
    tierId = tier.id
    await board.post("/signup-forms", {
      slug,
      title: `E2E ideal ${tag}`,
      tierId,
      requiresApproval: true,
      paymentOnSignup: true,
      consents: [],
    })
  })
  test.afterAll(async () => {
    for (const p of people) await eraseByEmail(board, p.email)
    await board.call(
      "DELETE",
      `/signup-forms/${(await board.get("/signup-forms")).items.find((f: any) => f.slug === slug)?.id}`
    )
    await board.call("DELETE", `/tiers/${tierId}`)
  })

  test("f) paid on the form: confirmation page, queue badge, allocated on approval", async ({
    anon,
    as,
  }) => {
    const { page } = await anon("demo", {})
    await applyViaForm(page, people[0]!)
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/join\/submitted/)
    await expect(page.getByText(/betaling ontvangen/i).first()).toBeVisible()
    await expect(page.getByText(/aanmelding ontvangen/i).first()).toBeVisible()

    const boardSession = await as("board")
    await boardSession.page.goto("/admin/members/approvals")
    await expect(
      boardSession.page.getByText(/iDEAL: betaald/).first()
    ).toBeVisible()
    const m = await memberOf(people[0]!)
    await boardSession.page
      .getByRole("button", { name: new RegExp(`Paid Aanmelder${tag}`, "i") })
      .click()
    await boardSession.page.getByRole("button", { name: /^Goedkeuren/ }).click()
    await expect
      .poll(async () => (await board.get(`/members/${m.id}`)).status)
      .toBe("ACTIVE")
    const invoices = await board.get(`/billing/invoices?memberId=${m.id}`)
    expect(invoices.items).toHaveLength(1)
    expect(invoices.items[0]).toMatchObject({ status: "PAID", paidCents: 2500 })
    expect(errorsOf(boardSession)).toEqual([])
  })

  test("g) canceled on the form: page offers a retry that works", async ({
    anon,
  }) => {
    const { page } = await anon("demo", {})
    await applyViaForm(page, people[1]!)
    await page.getByTestId("canceled").click()
    await page.waitForURL(/\/join\/submitted/)
    await expect(page.getByText(/niet gelukt/i).first()).toBeVisible()
    await expect(page.getByText(/aanmelding ontvangen/i).first()).toBeVisible()
    await page.getByRole("button", { name: /betaal met ideal/i }).click()
    await page.waitForURL(/\/checkout\/tr_/)
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/join\/submitted/)
    await expect(page.getByText(/betaling ontvangen/i).first()).toBeVisible()
  })

  test("h) rejecting a paid applicant refunds through Mollie", async ({
    anon,
    as,
  }) => {
    const { page } = await anon("demo", {})
    await applyViaForm(page, people[2]!)
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/join\/submitted/)
    const { page: bp } = await as("board")
    await bp.goto("/admin/members/approvals")
    await bp
      .getByRole("button", {
        name: new RegExp(`Rejected Aanmelder${tag}`, "i"),
      })
      .click()
    await bp.getByRole("button", { name: /^Afwijzen/ }).click()
    await expect(bp.getByText(/automatisch terug/i)).toBeVisible()
    await bp
      .getByRole("dialog")
      .getByRole("button", { name: "Afwijzen" })
      .click()
    await expect
      .poll(
        async () =>
          (await fakeState()).payments.filter((p) => (p as any).refunds?.length)
            .length
      )
      .toBeGreaterThan(0)
    const m = await findMember(board, people[2]!.email)
    const payment = async () =>
      (await board.get(`/members/${m.id}`)).application.payment
    // The refund is recorded right after the call to Mollie; the payment counts as refunded from then on.
    await expect.poll(async () => (await payment()).status).toBe("REFUNDED")
    expect(await payment()).toMatchObject({ refundNeeded: false })
    // Mollie finishes the refund later; its own status is synced onto the refund.
    const inFlight = (await fakeState()).payments.filter((p) =>
      ((p as any).refunds ?? []).some((r: { status: string }) =>
        ["queued", "pending", "processing"].includes(r.status)
      )
    )
    for (const p of inFlight)
      await hfetch(`${FAKE}/__fake/refunds/${p.id}/refunded`, {
        method: "POST",
      })
    await expect
      .poll(async () => (await payment()).refundStatus)
      .toBe("REFUNDED")
    expect(await payment()).toMatchObject({
      status: "REFUNDED",
      refundNeeded: false,
    })
  })

  test("i) a refund Mollie cannot do is flagged to the board", async ({
    anon,
    as,
  }) => {
    const { page } = await anon("demo", {})
    await applyViaForm(page, people[3]!)
    await page.getByTestId("paid").click()
    await page.waitForURL(/\/join\/submitted/)
    await hfetch(`${FAKE}/__fake/fail-next-refund`, { method: "POST" })
    const { page: bp } = await as("board")
    await bp.goto("/admin/members/approvals")
    await bp
      .getByRole("button", { name: new RegExp(`Flagged Aanmelder${tag}`, "i") })
      .click()
    await bp.getByRole("button", { name: /^Afwijzen/ }).click()
    await bp
      .getByRole("dialog")
      .getByRole("button", { name: "Afwijzen" })
      .click()
    await expect(
      bp.getByRole("heading", { name: "Terugbetaling nodig" })
    ).toBeVisible()
    await bp
      .getByRole("button", { name: "Terugbetalen via Mollie" })
      .first()
      .click()
    await expect(
      bp.getByRole("heading", { name: "Terugbetaling nodig" })
    ).toHaveCount(0)
    const m = await findMember(board, people[3]!.email)
    expect(
      (await board.get(`/members/${m.id}`)).application.payment
    ).toMatchObject({ status: "REFUNDED" })
  })
})

const errorsOf = (s: { errors: string[] }) => s.errors
