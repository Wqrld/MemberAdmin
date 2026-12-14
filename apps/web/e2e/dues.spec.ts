import fs from "node:fs"
import { test, expect } from "./fixtures"
import {
  apiAs,
  loginWithMagicLink,
  storageState,
  type Api,
} from "./helpers/api"
import { eraseByEmail, makeIban, uniq } from "./helpers/data"
import { TENANTS } from "./helpers/env"

/**
 * Dues end to end on the second association (clean ledger, English UI): rule ->
 * billing run -> invoices -> direct-debit batch -> bank statement -> debtors ->
 * member view. Everything created here is scoped to one throw-away tier, so the
 * batch only ever contains this run's invoices.
 */
const tag = uniq("due")
const tierName = `E2E dues ${tag}`
const members = [1, 2, 3, 4].map((n) => ({
  n,
  id: "",
  email: `e2e-due${n}-${tag}@e2e.test`.toLowerCase(),
  first: `Payer${n}`,
  last: `Dues${tag}`,
  iban: makeIban(),
}))
const AMOUNT = "25,00"

/** A weekday at least `days` ahead (UTC), as YYYY-MM-DD. */
/** Default is past the 14-day SEPA pre-notification period, so debtors who were not told yet are no obstacle. */
function collectionDate(days = 15): string {
  const d = new Date(Date.now() + days * 86_400_000)
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

test.describe.serial("Dues", () => {
  test.use({ baseURL: TENANTS.alfa.url, locale: "en-GB" })
  let board: Api
  let tierId = ""
  const invoiceNumbers: string[] = []
  let e2eIds: string[] = []
  let batchId = ""

  /** Archives this suite's rules and tiers, including strays from an aborted earlier run. */
  async function sweep() {
    const rules = await board.get("/billing/dues-rules")
    for (const r of (rules.items ?? rules) as any[])
      if (String(r.tierName).startsWith("E2E dues"))
        await board.call("DELETE", `/billing/dues-rules/${r.id}`)
    const tiers = await board.get("/tiers")
    for (const t of (tiers.items ?? tiers) as any[])
      if (String(t.name).startsWith("E2E dues"))
        await board.call("DELETE", `/tiers/${t.id}`)
  }

  test.beforeAll(async () => {
    board = await apiAs("alfaBoard")
    await sweep()
    await board.put("/settings/billing", {
      creditorId: "NL69ZZZ123456780000",
      creditorName: "Test Vereniging Alfa",
      creditorIban: makeIban(),
      collectionLeadDays: 2,
      paymentTermDays: 14,
    })
    const tier = await board.post("/tiers", {
      name: tierName,
      priceCents: 2500,
      billingInterval: "YEARLY",
      selfServe: false,
      requiresApproval: false,
    })
    tierId = tier.id
    for (const m of members) {
      const created = await board.post("/members", {
        firstName: m.first,
        lastName: m.last,
        email: m.email,
        status: "ACTIVE",
      })
      m.id = created.id
      // Active at once, no first charge: this test is about the recurring dues.
      await board.post(`/members/${m.id}/memberships`, {
        tierId,
        openCharge: false,
      })
      if (m.n <= 3)
        await board.post("/finance/mandates", {
          memberId: m.id,
          iban: m.iban,
          accountHolder: `${m.first} ${m.last}`,
          signedAt: new Date().toISOString(),
          signedVia: "PAPER",
        })
    }
  })

  test.afterAll(async () => {
    if (batchId)
      await board.call("POST", `/finance/collections/${batchId}/cancel`, {})
    for (const m of members) await eraseByEmail(board, m.email)
    await sweep()
  })

  test("treasurer creates a dues rule", async ({ as }) => {
    const { page, errors } = await as("alfaBoard", { locale: "en-GB" })
    await page.goto("/admin/finance/dues")
    await page.getByRole("button", { name: "Add dues rule" }).first().click()
    await page.locator("#dr-tier").selectOption({ label: tierName })
    await page.locator("#dr-amount").fill(AMOUNT)
    await page.locator("#dr-period").selectOption("YEARLY")
    await page.getByRole("dialog").locator("button[type=submit]").click()
    await expect(page.getByText("Rule saved")).toBeVisible()
    const rules = await board.get("/billing/dues-rules")
    const rule = ((rules.items ?? rules) as any[]).find(
      (r) => r.tierId === tierId
    )
    expect(rule.amountCents).toBe(2500)
    expect(errors).toEqual([])
  })

  test("billing run: preview, execute, invoices and PDF", async ({ as }) => {
    const { page, errors } = await as("alfaBoard", { locale: "en-GB" })
    await page.goto("/admin/finance/runs")
    const year = String(new Date().getFullYear())
    await page.locator("#run-period").selectOption(year)
    await page
      .getByRole("checkbox", { name: tierName })
      .check({ force: true })
      .catch(async () => {
        await page.getByText(tierName, { exact: true }).click()
      })
    await page.getByRole("button", { name: "Preview" }).click()
    await expect(page.getByText("Will be invoiced")).toBeVisible()
    for (const m of members)
      await expect(page.getByText(`${m.first} ${m.last}`)).toBeVisible()
    // Mail is not needed here (and keeps the run fast).
    await page.getByRole("button", { name: "Create 4 invoices" }).click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /Create/ })
      .click()
    await expect(page.getByText(/Run for .* finished/)).toBeVisible({
      timeout: 90_000,
    })

    const list = await board.get(`/billing/invoices?limit=100`)
    const mine = (list.items as any[]).filter((i) =>
      members.some((m) => m.id === i.memberId)
    )
    expect(mine).toHaveLength(4)
    for (const i of mine) {
      expect(i.totalCents ?? i.amountCents).toBe(2500)
      invoiceNumbers.push(i.number)
    }
    // Idempotent: a second preview bills nobody again.
    const again = await board.post("/billing/runs/preview", {
      periodKey: year,
      tierIds: [tierId],
    })
    expect(again.invoiceCount).toBe(0)

    // Invoice sheet + PDF download.
    await page.goto(`/admin/finance/invoices?id=${mine[0].id}`)
    await expect(
      page.getByText(`Invoice ${mine[0].number}`).first()
    ).toBeVisible()
    // The PDF link (opens in a new tab) serves a real PDF.
    const href = await page.locator('a[href$="/pdf"]').getAttribute("href")
    const pdf = await page.request.get(href!)
    expect(pdf.status()).toBe(200)
    expect(pdf.headers()["content-type"]).toContain("application/pdf")
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-")
    expect(errors).toEqual([])
  })

  test("direct debit batch and pain.008 download", async ({ as }) => {
    const { page, errors } = await as("alfaBoard", { locale: "en-GB" })
    await page.goto("/admin/finance/collections?new=true")
    await page.locator("#col-date").fill(collectionDate())
    // Invoices fall due 14 days after the run; collect everything due within the month.
    await page.locator("#col-due").fill(collectionDate(30))
    // Three members have a mandate, so three invoices are collectable; the fourth is not.
    await page.getByRole("button", { name: "Create batch of 3" }).click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Create batch" })
      .click()
    await expect(page.getByText("Batch created")).toBeVisible()

    const batches = await board.get("/finance/collections")
    const batch = ((batches.items ?? batches) as any[])[0]
    batchId = batch.id
    expect(batch.itemCount ?? batch.items?.length ?? 3).toBe(3)

    await page.goto(`/admin/finance/collections?id=${batchId}`)
    await expect(page.getByText("Not sent to your bank yet")).toBeVisible()
    const href = await page.locator('a[href$="/download"]').getAttribute("href")
    const res = await page.request.get(href!)
    expect(res.status()).toBe(200)
    const xml = (await res.body()).toString("utf8")
    expect(xml).toContain("pain.008.001.02")
    e2eIds = [...xml.matchAll(/<EndToEndId>([^<]+)<\/EndToEndId>/g)].map(
      (m) => m[1]!
    )
    expect(e2eIds).toHaveLength(3)
    // End-to-end ids are the invoice numbers of the three mandate holders.
    for (const id of e2eIds) expect(invoiceNumbers).toContain(id)
    expect(xml).toContain("<CtrlSum>75.00</CtrlSum>")
    expect(errors).toEqual([])
  })

  test("bank statement pays the collected invoices; one unmatched line is matched by hand", async ({
    as,
  }) => {
    const { page, errors } = await as("alfaBoard", { locale: "en-GB" })
    const fourth = members[3]!
    const fourthInvoice = (
      (await board.get("/billing/invoices?limit=100")).items as any[]
    ).find((i) => i.memberId === fourth.id)
    expect(fourthInvoice.status).toBe("OPEN")

    // Debtors: the member without a mandate still owes.
    await page.goto("/admin/finance/debtors")
    await expect(page.getByText(`${fourth.first} ${fourth.last}`)).toBeVisible()

    // Crafted CAMT.053: the bank collected the three debits (end-to-end ids from the pain.008 file)
    // and a fourth, unrelated credit of the same amount arrived by transfer.
    const entry = (
      ref: string,
      e2e: string | null,
      name: string,
      iban: string,
      remittance: string
    ) => `
      <Ntry><Amt Ccy="EUR">25.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><Dt>${new Date().toISOString().slice(0, 10)}</Dt></BookgDt><AcctSvcrRef>${ref}</AcctSvcrRef>
        <NtryDtls><TxDtls>${e2e ? `<Refs><EndToEndId>${e2e}</EndToEndId></Refs>` : ""}
          <RltdPties><Dbtr><Nm>${name}</Nm></Dbtr><DbtrAcct><Id><IBAN>${iban}</IBAN></Id></DbtrAcct></RltdPties>
          <RmtInf><Ustrd>${remittance}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`
    const camt = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>
  <GrpHdr><MsgId>E2E-${tag}</MsgId><CreDtTm>${new Date().toISOString().slice(0, 19)}</CreDtTm></GrpHdr>
  <Stmt><Id>E2E-STMT-${tag}</Id>
    <Acct><Id><IBAN>${makeIban("RABO")}</IBAN></Id><Ccy>EUR</Ccy></Acct>
    ${e2eIds.map((id, n) => entry(`E2E-${tag}-${n}`, id, "Collected", members[n]!.iban, "Contributie")).join("")}
    ${entry(`E2E-${tag}-9`, null, "Somebody Else", makeIban("INGB"), "Donatie")}
  </Stmt></BkToCstmrStmt></Document>`
    const file = `${process.cwd()}/e2e/.results/camt-${tag}.xml`
    fs.mkdirSync(`${process.cwd()}/e2e/.results`, { recursive: true })
    fs.writeFileSync(file, camt)

    await page.goto("/admin/finance/bank")
    await page.locator('input[type="file"]').setInputFiles(file)
    await expect(
      page.getByText("Statement processed", { exact: true }).first()
    ).toBeVisible()
    await expect(
      page.getByText(/3 matched to invoices, 1 need you/)
    ).toBeVisible()

    for (const id of e2eIds) {
      const inv = (
        (await board.get("/billing/invoices?limit=100")).items as any[]
      ).find((i) => i.number === id)
      expect(inv.status).toBe("PAID")
    }
    expect(
      ((await board.get("/billing/invoices?limit=100")).items as any[]).find(
        (i) => i.id === fourthInvoice.id
      ).status
    ).toBe("OPEN")

    // Manual match of the leftover line.
    await page.getByRole("tab", { name: "Needs matching" }).click()
    await page.getByRole("button", { name: "Match" }).first().click()
    await page.locator("#mt-q").fill(fourthInvoice.number)
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Match" })
      .first()
      .click()
    await expect(page.getByText("Payment matched")).toBeVisible()
    await expect
      .poll(
        async () =>
          (
            (await board.get("/billing/invoices?limit=100")).items as any[]
          ).find((i) => i.id === fourthInvoice.id).status
      )
      .toBe("PAID")

    // Debtors no longer lists the member.
    await page.goto("/admin/finance/debtors")
    await expect(page.getByText(`${fourth.first} ${fourth.last}`)).toHaveCount(
      0
    )
    expect(errors).toEqual([])
  })

  test("member sees the paid invoice on /payments; public pay-link return page renders", async ({
    browser,
    anon,
  }) => {
    const fourth = members[3]!
    const inv = (
      (await board.get("/billing/invoices?limit=100")).items as any[]
    ).find((i) => i.memberId === fourth.id)
    expect(inv.status).toBe("PAID")

    const cookie = await loginWithMagicLink("alfa", fourth.email)
    const ctx = await browser.newContext({
      baseURL: TENANTS.alfa.url,
      storageState: storageState("alfa", cookie),
      locale: "en-GB",
    })
    const page = await ctx.newPage()
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    await page.goto("/payments")
    await expect(page.getByText(inv.number).first()).toBeVisible()
    await expect(page.getByText("Nothing to pay")).toBeVisible()
    await expect(page.getByText(/^Paid on /)).toBeVisible()
    await ctx.close()

    // The Mollie redirect target works without a session and without calling Mollie.
    expect(inv.payUrl).toBeTruthy()
    const token = new URL(inv.payUrl, TENANTS.alfa.url).pathname
      .split("/")
      .filter(Boolean)
      .pop()!
    const visitor = await anon("alfa", { locale: "en-GB" })
    await visitor.page.goto(`/pay/${token}/return`)
    await expect(
      visitor.page.getByText(/Payment received|Already paid/).first()
    ).toBeVisible()
    await visitor.page.goto(`/pay/${token}`)
    await expect(visitor.page.getByText("Already paid").first()).toBeVisible()
    expect(visitor.errors).toEqual([])
    expect(errors).toEqual([])
  })
})
