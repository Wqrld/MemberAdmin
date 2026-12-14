import { test, expect } from "./fixtures"
import { eraseByEmail, findMember, uniq } from "./helpers/data"
import { tick } from "./helpers/ui"

const emails: string[] = []
const newApplicant = (label: string) => {
  const email = `e2e-sp-${label}-${uniq()}@e2e.test`.toLowerCase()
  emails.push(email)
  return email
}

/** A person typing at a normal pace: the proof-of-work and the minimum fill time must not get in the way. */
async function fillAndSend(
  page: import("@playwright/test").Page,
  email: string
) {
  await page.fill("#j-firstName", "Human")
  await page.fill("#j-lastName", "Speed")
  await page.fill("#j-email", email)
  for (const id of ["j-consent-DATA_SHARING", "j-terms"])
    if (await page.locator(`#${id}`).count()) await tick(page, id)
}

/** A plain form: no mandate or payment step to fill in. */
type FormRow = {
  id: string
  slug: string
  blockedCount: number
  active: boolean
  mandateOnSignup: boolean
  paymentOnSignup: boolean
}
const plainForm = async (board: {
  get: (p: string) => Promise<any>
}): Promise<FormRow | undefined> =>
  ((await board.get("/signup-forms")).items as FormRow[]).find(
    (f) => f.active && !f.mandateOnSignup && !f.paymentOnSignup
  )

test.describe("Sign-up spam protection", () => {
  test.afterAll(async ({ api }) => {
    const board = await api("board")
    for (const e of emails) await eraseByEmail(board, e)
  })

  test("human-speed signup succeeds at 390px (honeypot is invisible to assistive tech)", async ({
    anon,
    api,
  }) => {
    const { page, errors } = await anon("demo", { width: 390 })
    const board = await api("board")
    const slug = (await plainForm(board))?.slug
    const email = newApplicant("mobile")
    await page.goto(slug ? `/join/${slug}` : "/join")
    const trap = page.locator('input[name="company_website"]')
    await expect(trap).toHaveCount(1)
    await expect(trap).toHaveAttribute("tabindex", "-1")
    await expect(trap).toHaveAttribute("autocomplete", "off")
    await expect(
      page.locator('[aria-hidden="true"]:has(input[name="company_website"])')
    ).toHaveCount(1)
    await expect(
      page.getByRole("textbox", { name: /leeg|empty/i })
    ).toHaveCount(0)
    await fillAndSend(page, email)
    await page.waitForTimeout(3500)
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await expect(page).toHaveURL(/\/join\/submitted/)
    expect(await findMember(board, email)).toMatchObject({
      status: "PENDING_APPROVAL",
    })
    expect(errors).toEqual([])
  })

  test("a fast submit is held back until the form is old enough, then succeeds in the embed", async ({
    anon,
    api,
  }) => {
    const { page, errors } = await anon("demo", { width: 390 })
    const board = await api("board")
    const slug = (await plainForm(board))?.slug
    const email = newApplicant("embed")
    await page.goto(slug ? `/join/${slug}?embed=1` : "/join?embed=1")
    await fillAndSend(page, email)
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await expect(page).toHaveURL(/\/join\/submitted/, { timeout: 20_000 })
    await expect(page).toHaveURL(/embed=(1|true)/)
    expect(await findMember(board, email)).toMatchObject({
      status: "PENDING_APPROVAL",
    })
    expect(errors).toEqual([])
  })

  test("a bot that fills the honeypot sees success, nothing is stored, the form counts it", async ({
    anon,
    api,
  }) => {
    const { page } = await anon()
    const board = await api("board")
    const form = await plainForm(board)
    test.skip(!form, "needs a sign-up form")
    const email = newApplicant("bot")
    await page.goto(`/join/${form!.slug}`)
    await fillAndSend(page, email)
    await page
      .locator('input[name="company_website"]')
      .evaluate((el: HTMLInputElement) => {
        el.value = "https://spam.example"
      })
    await page.waitForTimeout(3500)
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await expect(page).toHaveURL(/\/join\/submitted/)
    expect(await findMember(board, email)).toBeFalsy()
    const after = ((await board.get("/signup-forms")).items as FormRow[]).find(
      (f) => f.id === form!.id
    )!
    expect(after.blockedCount).toBeGreaterThan(form.blockedCount)
  })
})
