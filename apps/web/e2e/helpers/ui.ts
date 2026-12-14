import type { Page } from "@playwright/test"

/** Ticks a (visually custom) checkbox by clicking its label; no-op when already checked. */
export async function tick(page: Page, id: string) {
  const box = page.locator(`#${id}`)
  const checked = async () =>
    (await box.getAttribute("aria-checked")) === "true" ||
    (await box.isChecked().catch(() => false))
  if (await checked()) return
  await page.locator(`label[for="${id}"]`).click()
}
