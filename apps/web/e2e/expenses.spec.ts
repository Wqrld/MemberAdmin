import fs from "node:fs"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { test, expect } from "./fixtures"
import { Api, apiAs, loginWithMagicLink, storageState } from "./helpers/api"
import { eraseByEmail, makeIban, uniq } from "./helpers/data"
import { API_URL, TENANTS } from "./helpers/env"
import { hfetch } from "./helpers/http"

type ClaimRow = { id: string; description: string; status: string }

/**
 * Expense claims (declaraties) end to end on the demo association (Dutch UI):
 * a member submits a two-receipt claim on a phone, the board sends it back,
 * the member fixes and resubmits it, the board approves it and pays it out
 * with a pain.001 batch. Also: the board cannot decide on its own claim, and
 * the receipt reader pre-fills amount and date from a photo.
 *
 * Screenshots of the key states go to E2E_SHOTS (default .results/expenses).
 */
const tag = uniq("exp")
const DESC = `E2E declaratie ${tag}`
const OWN_DESC = `E2E eigen declaratie ${tag}`
const RETURN_REASON = `De bon van de tweede regel is onleesbaar (${tag})`
const throwaway = {
  email: `e2e-exp-${tag}@e2e.test`.toLowerCase(),
  first: "Eva",
  last: `Leeg${tag}`,
}
const shots =
  process.env.E2E_SHOTS ??
  path.join(import.meta.dirname, ".results", "expenses")

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true })

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(1)
}

/** YYYY-MM-DD, `days` before today (local). */
function daysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** Draws lines of text on a white canvas in the browser and returns the PNG bytes. */
async function canvasPng(
  page: Page,
  lines: string[],
  size = { w: 240, h: 160 },
  font = 18
): Promise<Buffer> {
  const b64 = await page.evaluate(
    ({ lines, size, font }) => {
      const c = document.createElement("canvas")
      c.width = size.w
      c.height = size.h
      const g = c.getContext("2d")!
      g.fillStyle = "#fff"
      g.fillRect(0, 0, c.width, c.height)
      g.fillStyle = "#000"
      g.font = `${font}px monospace`
      lines.forEach((l, i) => g.fillText(l, 20, 20 + font * 1.6 * (i + 1)))
      return c.toDataURL("image/png").split(",")[1]!
    },
    { lines, size, font }
  )
  return Buffer.from(b64, "base64")
}

/** A one-page PDF with a text layer, small enough to build by hand. */
function tinyPdf(text: string): Buffer {
  const stream = `BT /F1 14 Tf 40 100 Td (${text}) Tj ET`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets)
    out += `${String(off).padStart(10, "0")} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, "latin1")
}

/** Uploads a receipt the way the SPA does (raw body, metadata on the query string). */
async function uploadReceipt(
  api: Api,
  bytes: Buffer,
  filename: string,
  contentType: string
): Promise<string> {
  const t = TENANTS[api.tenant]
  const q = new URLSearchParams({
    purpose: "RECEIPT",
    isPublic: "false",
    filename,
    contentType,
  })
  const res = await hfetch(`${API_URL}/api/files?${q}`, {
    method: "POST",
    headers: {
      host: t.host,
      origin: t.url,
      cookie: api.cookie!,
      "content-type": contentType,
    },
    body: bytes,
  })
  const body = (await res.json()) as { id: string }
  if (!res.ok) throw new Error(`upload ${res.status} ${JSON.stringify(body)}`)
  return body.id
}

/** The form card for receipt line `n` (1-based). */
const lineCard = (page: Page, n: number): Locator =>
  page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByText(`Bon ${n}`, { exact: true }) })

async function fillLine(
  page: Page,
  n: number,
  line: {
    date: string
    amount: string
    what: string
    category: string
    file: { name: string; mimeType: string; buffer: Buffer }
  }
) {
  const card = lineCard(page, n)
  // Typed first, so a receipt reading (which only fills empty fields) cannot race the input.
  await card.getByLabel("Datum aankoop").fill(line.date)
  await card.getByLabel("Bedrag").fill(line.amount)
  await card.getByLabel("Wat heb je gekocht?").fill(line.what)
  await card.getByLabel("Soort kosten").selectOption({ label: line.category })
  await card.locator('input[type="file"]').first().setInputFiles(line.file)
  await expect(card.getByText("Geüpload")).toBeVisible()
}

test.describe.serial("Expense claims", () => {
  let board: Api
  let member: Api
  let claimId = ""
  let claimNumber = ""
  let ownClaimId = ""
  let categoryId = ""
  let png: Buffer
  const pdf = tinyPdf("Webshop bestelling materiaal")

  test.beforeAll(async ({ browser }) => {
    board = await apiAs("board")
    member = await apiAs("member")

    // The module is on for the seeded demo; payout batches need the association's account.
    const modules = await board.get("/settings/modules")
    expect(modules.modules.expenses).toBe(true)
    const billing = await board.get("/settings/billing")
    if (!billing.creditorName || !billing.creditorIbanMasked)
      await board.put("/settings/billing", {
        creditorName: "U.S.V. Demo",
        creditorIban: makeIban("INGB"),
      })

    // Strays from an aborted earlier run must not sit in the queue or in this run's batch.
    for (const [api, p] of [
      [member, "/expenses/claims/me?limit=100"],
      [board, "/expenses/claims/me?limit=100"],
    ] as const) {
      for (const c of (await api.get(p)).items as ClaimRow[])
        if (
          String(c.description).startsWith("E2E") &&
          ["SUBMITTED", "RETURNED"].includes(c.status)
        )
          await api.call("POST", `/expenses/claims/${c.id}/withdraw`, {})
    }
    for (const c of (
      await board.get("/expenses/claims?status=APPROVED&limit=100")
    ).items as ClaimRow[])
      if (String(c.description).startsWith("E2E"))
        await board.call("POST", `/expenses/claims/${c.id}/mark-paid`, {
          paidOn: daysAgo(0),
        })

    categoryId = (
      (await member.get("/expenses/categories")).items as Array<{
        id: string
        name: string
      }>
    ).find((c) => c.name === "Materiaal")!.id

    const ctx = await browser.newContext()
    png = await canvasPng(await ctx.newPage(), ["Bakker Bart", "2x krentenbol"])
    await ctx.close()
    fs.mkdirSync(shots, { recursive: true })
  })

  test.afterAll(async () => {
    if (ownClaimId)
      await board.call("POST", `/expenses/claims/${ownClaimId}/withdraw`, {})
    await eraseByEmail(board, throwaway.email)
  })

  test("a member without claims sees the empty state (390px)", async ({
    browser,
  }) => {
    await board.post("/members", {
      firstName: throwaway.first,
      lastName: throwaway.last,
      email: throwaway.email,
      status: "ACTIVE",
    })
    const cookie = await loginWithMagicLink("demo", throwaway.email)
    const ctx = await browser.newContext({
      baseURL: TENANTS.demo.url,
      storageState: storageState("demo", cookie),
      viewport: { width: 390, height: 844 },
      locale: "nl-NL",
    })
    const page = await ctx.newPage()
    await page.goto("/expenses")
    await expect(page.getByText("Nog geen declaraties")).toBeVisible()
    await expect(
      page.getByRole("link", { name: "Nieuwe declaratie" })
    ).toBeVisible()
    await noSideScroll(page)
    await shot(page, "01-member-list-empty-390")
    await ctx.close()
  })

  test("member submits a claim with two receipts on a phone (390px)", async ({
    as,
  }) => {
    const { page, errors } = await as("member", { width: 390 })
    await page.goto("/")
    await page.getByRole("button", { name: "Toggle Sidebar" }).first().click()
    await page.getByRole("link", { name: "Declaraties", exact: true }).click()
    await expect(page).toHaveURL(/\/expenses$/)
    await expect(
      page.getByRole("heading", { name: "Declaraties", level: 1 })
    ).toBeVisible()

    await page.getByRole("link", { name: "Nieuwe declaratie" }).first().click()
    await expect(page).toHaveURL(/\/expenses\/new$/)
    await page.locator("#c-description").fill(DESC)

    await fillLine(page, 1, {
      date: daysAgo(3),
      amount: "12,34",
      what: "Chips en fris voor de borrel",
      category: "Boodschappen",
      file: { name: "bon-bakker.png", mimeType: "image/png", buffer: png },
    })
    await page.getByRole("button", { name: "Nog een bon toevoegen" }).click()
    await fillLine(page, 2, {
      date: daysAgo(2),
      amount: "7,5",
      what: "Schilderstape",
      category: "Materiaal",
      file: { name: "webshop.pdf", mimeType: "application/pdf", buffer: pdf },
    })
    // Running total: 12,34 + 7,50.
    await expect(
      page.getByText("Totaal", { exact: true }).locator("..")
    ).toContainText("19,84")

    // Always enter an account: the first run (no profile IBAN) saves it to the profile by default,
    // later runs pick "Een andere rekening" next to it.
    const iban = page.locator("#c-iban")
    if (!(await iban.isVisible()))
      await page.getByText("Een andere rekening").click()
    await iban.fill(makeIban("RABO"))
    await page.locator("#c-holder").fill("S. Jansen")
    await expect(page.getByText("Geldig IBAN")).toBeVisible()
    // Once the readers are done: amount and date were already typed, so no "nothing recognised" note.
    await expect(page.getByText(/^Bon (voorbereiden|lezen)/)).toHaveCount(0, {
      timeout: 90_000,
    })
    await expect(page.getByText("Geen bedrag of datum herkend")).toHaveCount(0)
    await noSideScroll(page)
    await shot(page, "02-member-claim-form-390")

    await page.getByRole("button", { name: "Indienen" }).click()
    await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]{36}$/)
    claimId = page.url().split("/").pop()!
    await expect(page.getByRole("heading", { name: DESC })).toBeVisible()
    await expect(page.getByText("Ingediend").first()).toBeVisible()
    const detail = await member.get(`/expenses/claims/${claimId}`)
    claimNumber = detail.number
    expect(detail.totalCents).toBe(1984)
    expect(detail.lines).toHaveLength(2)
    expect(claimNumber).toMatch(/^D\d{4}-\d{4}$/)

    await page.getByRole("link", { name: "Alle declaraties" }).click()
    const row = page.getByRole("link", { name: new RegExp(DESC) })
    await expect(row).toContainText(claimNumber)
    await expect(row).toContainText("Ingediend")
    await expect(row).toContainText("19,84")
    await expect(row).toContainText("2 bonnen")
    await noSideScroll(page)
    await shot(page, "03-member-list-filled-390")

    await row.click()
    await expect(page.getByRole("heading", { name: DESC })).toBeVisible()
    await expect(page.getByText("Chips en fris voor de borrel")).toBeVisible()
    await expect(page.getByText("Schilderstape")).toBeVisible()
    await noSideScroll(page)
    await shot(page, "04-member-detail-submitted-390")
    expect(errors).toEqual([])
  })

  test("board sees the attention card and the queue (390px)", async ({
    as,
  }) => {
    const { page } = await as("board", { width: 390 })
    await page.goto("/admin")
    const card = page.getByRole("link", { name: /Declaraties te beoordelen/ })
    await expect(card).toBeVisible()
    await expect(card).toContainText(/[1-9]/)
    await card.click()
    await expect(page).toHaveURL(/\/admin\/finance\/expenses/)
    await expect(page.getByText(claimNumber).first()).toBeVisible()
    await noSideScroll(page)
    // All status tabs fit (they wrap), none hidden off-screen.
    await expect(page.getByRole("tab", { name: "Betaald" })).toBeInViewport({
      ratio: 1,
    })
    await expect(
      page.getByRole("tab", { name: "Alle", exact: true })
    ).toBeInViewport({ ratio: 1 })
    await shot(page, "05-admin-queue-390")
  })

  test("board opens the claim and sends it back with a reason (1280px)", async ({
    as,
  }) => {
    const { page, errors } = await as("board")
    await page.goto("/admin/finance/expenses")
    await expect(
      page.getByRole("heading", { name: "Declaraties", level: 1 })
    ).toBeVisible()
    await expect(
      page.getByRole("tab", { name: "Te beoordelen" })
    ).toHaveAttribute("aria-selected", "true")
    await expect(page.getByText(claimNumber)).toBeVisible()
    await shot(page, "06-admin-queue-1280")

    await page.getByText(claimNumber).click()
    const sheet = page.getByRole("dialog")
    await expect(sheet.getByText(DESC)).toBeVisible()
    await expect(sheet.getByText("Chips en fris voor de borrel")).toBeVisible()
    await expect(sheet.getByText("19,84").first()).toBeVisible()
    // Receipts inline: the photo as an image, the PDF as a link.
    await expect(
      sheet.getByRole("img", { name: /bon-bakker\.png/ })
    ).toBeVisible()
    await expect(
      sheet.getByRole("link", { name: /Bon openen \(PDF\)/ })
    ).toBeVisible()
    await shot(page, "07-admin-claim-drawer-1280")

    await sheet.getByRole("button", { name: "Terugsturen" }).click()
    const dialog = page.getByRole("dialog", {
      name: `${claimNumber} terugsturen`,
    })
    // A reason is required.
    await dialog.getByRole("button", { name: "Terugsturen" }).click()
    await expect(dialog.getByText("Schrijf kort waarom")).toBeVisible()
    await dialog.locator("#claim-reason").fill(RETURN_REASON)
    await dialog.getByRole("button", { name: "Terugsturen" }).click()
    await expect(page.getByText(`${claimNumber} teruggestuurd`)).toBeVisible()
    expect((await board.get(`/expenses/claims/${claimId}`)).status).toBe(
      "RETURNED"
    )
    expect(errors).toEqual([])
  })

  test("member reads the reason, edits and resubmits (390px)", async ({
    as,
  }) => {
    const { page, errors } = await as("member", { width: 390 })
    await page.goto("/expenses")
    const row = page.getByRole("link", { name: new RegExp(DESC) })
    await expect(row).toContainText("Teruggestuurd")
    await expect(row).toContainText("Actie nodig")
    await row.click()
    await expect(
      page.getByText("De penningmeester heeft je declaratie teruggestuurd")
    ).toBeVisible()
    await expect(page.getByRole("blockquote")).toHaveText(RETURN_REASON)
    const timeline = page.getByTestId("claim-timeline")
    await expect(timeline).toContainText("Teruggestuurd door de penningmeester")
    await expect(timeline).toContainText(RETURN_REASON)
    await noSideScroll(page)
    await shot(page, "08-member-detail-returned-390")

    await page.getByRole("link", { name: "Aanpassen" }).click()
    await expect(
      page.getByRole("heading", { name: `Declaratie ${claimNumber} aanpassen` })
    ).toBeVisible()
    const second = lineCard(page, 2)
    await second.getByLabel("Bedrag").fill("8,25")
    await second
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "webshop-beter.pdf",
        mimeType: "application/pdf",
        buffer: tinyPdf("Webshop factuur, nu leesbaar"),
      })
    await expect(second.getByText("Geüpload")).toBeVisible()
    await expect(
      page.getByText("Totaal", { exact: true }).locator("..")
    ).toContainText("20,59")
    await shot(page, "09-member-edit-returned-390")
    await page
      .getByRole("button", { name: "Opslaan en opnieuw indienen" })
      .click()

    await expect(page).toHaveURL(new RegExp(`/expenses/${claimId}$`))
    await expect(page.getByText("Ingediend").first()).toBeVisible()
    await expect(page.getByText("20,59").first()).toBeVisible()
    const detail = await member.get(`/expenses/claims/${claimId}`)
    expect(detail.status).toBe("SUBMITTED")
    expect(detail.totalCents).toBe(2059)
    expect(errors).toEqual([])
  })

  test("board approves and pays out with a pain.001 batch; the member sees it paid", async ({
    as,
  }) => {
    const { page, errors } = await as("board")
    await page.goto(`/admin/finance/expenses?id=${claimId}`)
    const sheet = page.getByRole("dialog")
    await expect(sheet.getByText("Schilderstape")).toBeVisible()
    await expect(sheet.getByText("20,59").first()).toBeVisible()
    await sheet.getByRole("button", { name: "Goedkeuren" }).click()
    const confirm = page.getByRole("alertdialog")
    await expect(confirm).toContainText(`${claimNumber} goedkeuren?`)
    await confirm.getByRole("button", { name: "Goedkeuren" }).click()
    await expect(page.getByText(`${claimNumber} goedgekeurd`)).toBeVisible()
    await expect(sheet.getByText("Goedgekeurd").first()).toBeVisible()
    await page.keyboard.press("Escape")

    // Payout batch from the Uitbetalingen page, with only this run's claim selected.
    await page.goto("/admin/finance/payouts")
    await expect(
      page.getByRole("heading", { name: "Uitbetalingen", level: 1 })
    ).toBeVisible()
    await page
      .getByRole("button", { name: "Nieuwe uitbetaling" })
      .first()
      .click()
    const dialog = page.getByRole("dialog", { name: "Nieuwe uitbetaling" })
    const mine = dialog.locator("li label").filter({ hasText: claimNumber })
    await expect(mine).toBeVisible()
    await expect(mine).toContainText("20,59")
    const others = dialog
      .locator("li label")
      .filter({ hasNotText: claimNumber })
    for (const other of await others.all())
      await other.getByRole("checkbox").click()
    await expect(
      dialog.getByRole("button", { name: "Bestand maken voor 1 declaratie" })
    ).toBeEnabled()
    await expect(dialog.getByText(/Wordt betaald vanaf/)).toBeVisible()
    await shot(page, "10-admin-payout-dialog-1280")

    await dialog
      .getByRole("button", { name: "Bestand maken voor 1 declaratie" })
      .click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Bestand maken" })
      .click()
    await expect(page.getByText("Uitbetaling gemaakt")).toBeVisible()
    const batchSheet = page.getByRole("dialog")
    await expect(
      batchSheet.getByText("Download het bestand en upload het bij je bank")
    ).toBeVisible()
    await shot(page, "11-admin-payout-batch-created-1280")

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      batchSheet.getByRole("link", { name: "Bestand downloaden" }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(/\.xml$/)
    const xml = fs.readFileSync((await download.path())!, "utf8")
    expect(xml).toContain("urn:iso:std:iso:20022:tech:xsd:pain.001.001.03")
    expect(xml).toMatch(/<NbOfTxs>1<\/NbOfTxs>/)
    expect(xml).toMatch(/<CtrlSum>20\.59<\/CtrlSum>/)
    expect(xml).toMatch(/<InstdAmt Ccy="EUR">20\.59<\/InstdAmt>/)
    expect(xml).toMatch(new RegExp(`<Ustrd>[^<]*${claimNumber}[^<]*</Ustrd>`))
    expect(xml).toContain("S. Jansen")

    await batchSheet
      .getByRole("button", { name: "Markeren als verstuurd" })
      .click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Ja, verstuurd" })
      .click()
    await expect(
      batchSheet.getByText("Verstuurd naar de bank, wacht op uitvoering")
    ).toBeVisible()
    expect((await board.get(`/expenses/claims/${claimId}`)).status).toBe(
      "PAYING"
    )

    await batchSheet
      .getByRole("button", { name: "Markeren als verwerkt" })
      .click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Markeren als verwerkt" })
      .click()
    await expect(
      batchSheet.getByText("De bank heeft deze uitbetaling uitgevoerd")
    ).toBeVisible()
    await shot(page, "12-admin-payout-batch-processed-1280")
    await page.keyboard.press("Escape")

    const paid = await board.get(`/expenses/claims/${claimId}`)
    expect(paid.status).toBe("PAID")
    expect(paid.paidVia).toBe("BATCH")
    expect(paid.payout).toMatchObject({
      status: "PROCESSED",
      itemStatus: "PAID",
    })
    await page.goto(`/admin/finance/expenses?status=PAID&id=${claimId}`)
    await expect(
      page.getByRole("dialog").getByText("Betaald").first()
    ).toBeVisible()
    // The full history survives the resubmit, and links to the batch.
    const history = page.getByTestId("claim-history")
    await expect(history.locator('[data-event="returned"]')).toContainText(
      RETURN_REASON
    )
    await expect(history.locator('[data-event="resubmitted"]')).toBeVisible()
    await expect(history.locator('[data-event="approved"]')).toBeVisible()
    await expect(history.locator('[data-event="paid"]')).toBeVisible()
    await expect(
      history.locator('[data-event="payout_started"]').getByRole("link")
    ).toHaveAttribute(
      "href",
      new RegExp(`/admin/finance/payouts\\?id=${paid.payout.batchId}`)
    )
    await history.scrollIntoViewIfNeeded()
    await shot(page, "07b-admin-claim-drawer-paid-1280")
    expect(errors).toEqual([])

    const phone = await as("member", { width: 390 })
    await phone.page.goto("/expenses")
    await expect(
      phone.page.getByRole("link", { name: new RegExp(DESC) })
    ).toContainText(/betaald/i)
    await phone.page.goto(`/expenses/${claimId}`)
    await expect(phone.page.getByText(/betaald/i).first()).toBeVisible()
    const timeline = phone.page.getByTestId("claim-timeline")
    await expect(timeline).toContainText(RETURN_REASON)
    await expect(timeline).toContainText("Opnieuw ingediend")
    await expect(timeline).toContainText("Goedgekeurd door de penningmeester")
    await expect(timeline).toContainText("Overgemaakt via de bank")
    await noSideScroll(phone.page)
    await shot(phone.page, "13-member-detail-paid-390")
  })

  test("board cannot decide on its own claim", async ({ as }) => {
    const receiptId = await uploadReceipt(
      board,
      png,
      "eigen-bon.png",
      "image/png"
    )
    const own = await board.post("/expenses/claims/me", {
      description: OWN_DESC,
      lines: [
        {
          spentOn: daysAgo(1),
          description: "Bloemen voor de jubilaris",
          categoryId,
          amountCents: 1995,
          receiptFileId: receiptId,
        },
      ],
      iban: makeIban(),
      accountHolder: "M. van der Berg",
    })
    ownClaimId = own.id

    const { page } = await as("board")
    await page.goto(`/admin/finance/expenses?id=${ownClaimId}`)
    const sheet = page.getByRole("dialog")
    await expect(sheet.getByText(OWN_DESC)).toBeVisible()
    await expect(sheet.getByText("Dit is je eigen declaratie")).toBeVisible()
    await expect(sheet.getByRole("button", { name: "Goedkeuren" })).toHaveCount(
      0
    )
    await expect(
      sheet.getByRole("button", { name: "Terugsturen" })
    ).toHaveCount(0)
    await expect(sheet.getByRole("button", { name: "Afwijzen" })).toHaveCount(0)
    await shot(page, "14-admin-own-claim-1280")

    const r = await board.call(
      "POST",
      `/expenses/claims/${ownClaimId}/approve`,
      {}
    )
    expect(r.status).toBe(403)
    expect(JSON.stringify(r.body)).toContain("own_claim")
  })

  test("categories page (1280px and 390px)", async ({ as }) => {
    for (const width of [1280, 390]) {
      const { page } = await as("board", { width })
      await page.goto("/admin/finance/expenses/categories")
      await expect(
        page.getByRole("heading", { name: "Kostensoorten", level: 1 })
      ).toBeVisible()
      for (const name of ["Boodschappen", "Materiaal", "Reiskosten", "Overig"])
        await expect(
          page.getByText(name, { exact: true }).first()
        ).toBeVisible()
      await noSideScroll(page)
      await shot(page, `15-admin-categories-${width}`)
    }
  })

  test("the receipt reader pre-fills amount and date from a photo (390px)", async ({
    as,
  }) => {
    test.slow()
    const { page } = await as("member", { width: 390 })
    await page.goto("/expenses/new")
    await expect(
      page.getByRole("heading", { name: "Nieuwe declaratie" })
    ).toBeVisible()
    const date = daysAgo(4)
    const [y, m, d] = date.split("-")
    const receipt = await canvasPng(
      page,
      [
        "SUPERMARKT DE HOEK",
        `Datum: ${d}-${m}-${y}`,
        "Brood         2,50",
        "Kaas         10,00",
        "TOTAAL       12,50",
        "PIN          12,50",
      ],
      { w: 900, h: 560 },
      40
    )
    const card = lineCard(page, 1)
    await card.locator('input[type="file"]').first().setInputFiles({
      name: "kassabon.png",
      mimeType: "image/png",
      buffer: receipt,
    })
    await expect(card.getByText("Geüpload")).toBeVisible()
    await expect(card.getByLabel("Bedrag")).toHaveValue("12,50", {
      timeout: 90_000,
    })
    await expect(card.getByLabel("Datum aankoop")).toHaveValue(date)
    await expect(card.getByText("Uit bon gelezen — controleer")).toHaveCount(2)
    await shot(page, "16-member-receipt-prefill-390")
    // Leave without submitting.
    await page.getByRole("button", { name: "Annuleren" }).click()
    await expect(page).toHaveURL(/\/expenses$/)
  })
})
