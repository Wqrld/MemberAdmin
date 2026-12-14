import path from "node:path"
import { test, expect } from "./fixtures"
import { uniq } from "./helpers/data"
import type { Api } from "./helpers/api"

/**
 * Sponsors admin: add with logo and link, edit, see it on the member
 * dashboard, remove. Runs at desktop and phone width; screenshots land in
 * `e2e/.results/sponsors/`.
 */
const SHOTS = path.join(import.meta.dirname, ".results", "sponsors")

// 1×1 transparent PNG: enough for the upload and the <img> to render.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
)

/** A failed run must not leave sponsors on the shared demo association. */
async function removeSponsors(api: Api, prefix: string) {
  const { items } = await api.get<{ items: { id: string; name: string }[] }>(
    "/sponsors?limit=100"
  )
  for (const sponsor of items.filter((s) => s.name.startsWith(prefix))) {
    // Already gone (removed in the test itself) is fine.
    const res = await api.call("DELETE", `/sponsors/${sponsor.id}`)
    if (res.status !== 404 && (res.status < 200 || res.status >= 300))
      throw new Error(
        `cleanup: DELETE /sponsors/${sponsor.id} -> ${res.status}`
      )
  }
}

// Once for the file: inside the loop below it was registered for every width and ran twice per test.
test.afterEach(async ({ api }) => {
  await removeSponsors(await api("board"), "Sponsor")
})

for (const width of [1280, 390]) {
  test(`sponsors admin at ${width}px`, async ({ as }) => {
    const name = uniq("Sponsor")
    const { page, errors } = await as("board", { width, locale: "nl-NL" })

    await page.goto("/admin/sponsors")
    await expect(
      page.getByRole("heading", { name: "Sponsors", level: 1 })
    ).toBeVisible()
    await page.screenshot({ path: path.join(SHOTS, `${width}-list.png`) })

    // Create
    await page
      .getByRole("button", { name: "Sponsor toevoegen" })
      .first()
      .click()
    const sheet = page.getByRole("dialog")
    await sheet.getByLabel("Naam").fill(name)
    await sheet
      .locator("#sp-image")
      .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG })
    await expect(
      sheet.getByRole("button", { name: "Afbeelding vervangen" })
    ).toBeVisible()
    await sheet.getByLabel("Website (optioneel)").fill("bloem.example")
    await sheet.getByLabel("Volgorde").selectOption("first")
    await sheet.getByLabel("Tonen tot en met").fill("2020-01-01")
    await sheet.getByLabel("Tonen vanaf").fill("2021-01-01")
    await sheet.getByRole("button", { name: "Sponsor toevoegen" }).click()
    await expect(
      sheet.getByText("De einddatum kan niet voor de begindatum liggen.")
    ).toBeVisible()
    await page.screenshot({ path: path.join(SHOTS, `${width}-form-error.png`) })

    await sheet.getByLabel("Tonen tot en met").fill("")
    await sheet.getByLabel("Tonen vanaf").fill("")
    await sheet.getByRole("button", { name: "Sponsor toevoegen" }).click()
    await expect(sheet).toBeHidden()

    const row = page.getByRole("listitem").filter({ hasText: name })
    await expect(row).toBeVisible()
    await expect(row.getByText("Nu zichtbaar")).toBeVisible()
    await expect(row.getByText("bloem.example")).toBeVisible()
    await page.screenshot({
      path: path.join(SHOTS, `${width}-list-filled.png`),
    })

    // Members see it on their dashboard (footer placement is the default).
    await page.goto("/")
    await expect(page.getByRole("link", { name })).toBeVisible()
    await page.screenshot({
      path: path.join(SHOTS, `${width}-dashboard.png`),
      fullPage: true,
    })

    // Edit
    await page.goto("/admin/sponsors")
    await page
      .getByRole("listitem")
      .filter({ hasText: name })
      .getByRole("button", { name: "Bewerken" })
      .click()
    await expect(page.getByRole("dialog").getByLabel("Naam")).toHaveValue(name)
    await page.waitForTimeout(500) // let the sheet finish sliding in before the screenshot
    await page.screenshot({ path: path.join(SHOTS, `${width}-edit.png`) })
    await page
      .getByRole("dialog")
      .getByLabel("Waar tonen")
      .selectOption("header")
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Wijzigingen opslaan" })
      .click()
    await expect(page.getByRole("dialog")).toBeHidden()
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: name })
        .getByText("Bovenaan de startpagina")
    ).toBeVisible()

    // Remove
    await page
      .getByRole("listitem")
      .filter({ hasText: name })
      .getByRole("button", { name: `${name} verwijderen` })
      .click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Sponsor verwijderen" })
      .click()
    await expect(
      page.getByRole("listitem").filter({ hasText: name })
    ).toHaveCount(0)

    // No horizontal overflow on the phone layout.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(overflow).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
  })
}
