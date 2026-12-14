import { test, expect } from "./fixtures"
import { eraseByEmail, findMember, makeIban, uniq } from "./helpers/data"
import { loginWithMagicLink, storageState, type Api } from "./helpers/api"
import { TENANTS } from "./helpers/env"

const tag = uniq("reg")
const people = [1, 2, 3].map((n) => ({
  n,
  email: `e2e-reg${n}-${tag}@e2e.test`.toLowerCase(),
  first: `Lid${n}`,
  last: `Reg${tag}`,
  id: "",
}))

test.describe.serial("Member list", () => {
  let board: Api
  const imported: string[] = []

  test.beforeAll(async ({ api }) => {
    board = await api("board")
    for (const p of people) {
      const m = await board.post("/members", {
        firstName: p.first,
        lastName: p.last,
        email: p.email,
        status: "ACTIVE",
      })
      p.id = m.id
    }
  })

  test.afterAll(async () => {
    for (const p of people) await eraseByEmail(board, p.email)
    for (const e of imported) await eraseByEmail(board, e)
    const filters = await board.get("/saved-filters")
    for (const f of (filters.items ?? filters) as any[])
      if (String(f.name).startsWith(`E2E ${tag}`))
        await board.call("DELETE", `/saved-filters/${f.id}`)
  })

  test("member edits own address and IBAN", async ({ browser }) => {
    const me = people[0]!
    const cookie = await loginWithMagicLink("demo", me.email)
    const ctx = await browser.newContext({
      baseURL: TENANTS.demo.url,
      storageState: storageState("demo", cookie),
      locale: "nl-NL",
    })
    const page = await ctx.newPage()
    const iban = makeIban()
    await page.goto("/profile")
    await page.fill("#f-addressLine1", "Teststraat 12")
    await page.fill("#f-postalCode", "3511 AB")
    await page.fill("#f-city", "Utrecht")
    await page.fill("#f-iban", iban)
    await page.fill("#f-accountHolder", `L. ${me.last}`)
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/members/me") && r.request().method() === "PATCH"
    )
    await page.getByRole("button", { name: "Wijzigingen opslaan" }).click()
    const res = await saved
    expect(res.status(), await res.text()).toBe(200)

    await page.reload()
    await expect(page.locator("#f-addressLine1")).toHaveValue("Teststraat 12")
    await expect(page.locator("#f-city")).toHaveValue("Utrecht")
    expect(
      (await page.locator("#f-iban").inputValue()).replaceAll(" ", "")
    ).toBe(iban)

    // The board sees the address, but only a masked IBAN in the member detail.
    const detail = await board.get(`/members/${me.id}`)
    expect(detail.city).toBe("Utrecht")
    expect(detail.ibanMasked).toMatch(/^NL\d\d/)
    expect(detail.ibanMasked).not.toContain(iban.slice(8, 14))
    await ctx.close()
  })

  test("board filters the register: saved filter and as-of", async ({ as }) => {
    const { page, errors } = await as("board")
    await page.goto("/admin/members")
    await page.getByRole("searchbox").fill(tag)
    await expect(page.getByText("3 leden", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: "Status" }).click()
    await page
      .getByRole("menuitemcheckbox", { name: "Actief", exact: true })
      .click()
    await page.keyboard.press("Escape")
    await expect(page.getByText("3 leden", { exact: true })).toBeVisible()

    await page.getByRole("button", { name: "Filter opslaan" }).click()
    await page.locator("#sf-name").fill(`E2E ${tag} actief`)
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Opslaan" })
      .click()
    await expect(page.getByText("Filter opgeslagen.")).toBeVisible()

    // Applying the saved filter on a fresh page restores the conditions.
    await page.goto("/admin/members")
    await page.getByRole("button", { name: "Opgeslagen filters" }).click()
    await page
      .getByRole("menuitem", { name: new RegExp(`E2E ${tag} actief`) })
      .click()
    await expect(page.getByText("3 leden", { exact: true })).toBeVisible()

    // As-of in the past: these members did not exist yet.
    await page.locator("#as-of").fill("2024-01-01")
    await expect(page.getByText("Niemand gevonden")).toBeVisible()
    await page.getByRole("button", { name: "Toon leden van vandaag" }).click()
    await expect(page.getByText("3 leden", { exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })

  test("bulk status change with dry-run preview, note, trash and restore", async ({
    as,
  }) => {
    const { page, errors } = await as("board")
    await page.goto("/admin/members")
    await page.getByRole("searchbox").fill(tag)
    await expect(page.getByText("3 leden", { exact: true })).toBeVisible()
    await page.getByLabel("Alle geladen leden selecteren").check()
    await expect(page.getByText("3 leden geselecteerd")).toBeVisible()
    await page.getByRole("button", { name: "Acties" }).click()
    await page.getByRole("menuitem", { name: "Status wijzigen" }).click()
    const dialog = page.getByRole("dialog")
    await dialog.locator("#bulk-status").selectOption("INACTIVE")
    // Dry-run: the preview says what would happen, nothing has changed yet.
    await expect(
      dialog.getByText("3 van 3 leden worden verwerkt. 0 worden overgeslagen.")
    ).toBeVisible()
    for (const p of people)
      expect((await board.get(`/members/${p.id}`)).status).toBe("ACTIVE")
    await dialog.getByRole("button", { name: "Toepassen op 3 leden" }).click()
    await expect(page.getByText("3 gewijzigd, 0 overgeslagen.")).toBeVisible()
    for (const p of people)
      expect((await board.get(`/members/${p.id}`)).status).toBe("INACTIVE")

    // Notes live on the member record.
    const target = people[1]!
    await page.goto(`/admin/members/${target.id}`)
    await page.getByRole("tab", { name: "Notities" }).click()
    await page
      .getByPlaceholder("Alleen het bestuur kan dit lezen.")
      .fill(`E2E note ${tag}`)
    await page.getByRole("button", { name: "Notitie toevoegen" }).click()
    await expect(page.getByText(`E2E note ${tag}`)).toBeVisible()
    // The note shows as soon as it is added; the API call may still be on its way.
    await expect
      .poll(
        async () =>
          ((await board.get(`/members/${target.id}/notes`)).items ?? []).length
      )
      .toBe(1)

    // Trash and restore.
    await page.getByRole("button", { name: "Meer acties" }).click()
    await page.getByRole("menuitem", { name: "Naar prullenbak" }).click()
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Naar prullenbak" })
      .click()
    await expect(page).toHaveURL(/\/admin\/members$/)
    expect(await findMember(board, target.email)).toBeNull()
    await page.goto("/admin/members/trash")
    // The trashed record opens with its banner (regression: used to 404).
    await page
      .getByRole("link", { name: new RegExp(target.last) })
      .first()
      .click()
    await expect(page.getByText("Dit lid staat in de prullenbak")).toBeVisible()
    await page.goto("/admin/members/trash")
    await page
      .getByRole("row", { name: new RegExp(target.email) })
      .getByRole("button", { name: "Herstellen" })
      .click()
    await expect
      .poll(async () => (await findMember(board, target.email))?.id)
      .toBe(target.id)
    expect(errors).toEqual([])
  })

  test("CSV import wizard: dry-run, then commit of three rows", async ({
    as,
  }) => {
    const { page, errors } = await as("board")
    const rows = [1, 2, 3].map((n) => ({
      email: `e2e-imp${n}-${tag}@e2e.test`.toLowerCase(),
      first: `Imp${n}`,
      last: `Csv${tag}`,
    }))
    imported.push(...rows.map((r) => r.email))
    const csv =
      "E-mail,Voornaam,Achternaam\n" +
      rows.map((r) => `${r.email},${r.first},${r.last}`).join("\n") +
      "\n"
    await page.goto("/admin/members/import")
    await page.locator("#imp-file").setInputFiles({
      name: `e2e-${tag}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    })
    await page.getByRole("button", { name: "Uploaden en verder" }).click()
    await page.getByRole("button", { name: "Bestand controleren" }).click()
    // Dry-run result: nothing saved yet.
    await expect(
      page.getByText("Dit is een proefrun. Er is nog niets opgeslagen.")
    ).toBeVisible()
    expect(await findMember(board, rows[0]!.email)).toBeNull()
    await page.getByRole("button", { name: "3 leden importeren" }).click()
    await expect(page.getByText("Import afgerond")).toBeVisible({
      timeout: 60_000,
    })
    for (const r of rows)
      expect(await findMember(board, r.email)).toMatchObject({
        lastName: r.last,
      })
    expect(errors).toEqual([])
  })
})
