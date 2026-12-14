import { test, expect } from "./fixtures"
import { eraseByEmail, findMember, makeIban, uniq } from "./helpers/data"
import { tick } from "./helpers/ui"
import { getMail, linkMatching, waitForMail } from "./helpers/mail"

const emails: string[] = []
const newApplicant = (label: string) => {
  const email = `e2e-${label}-${uniq()}@e2e.test`.toLowerCase()
  emails.push(email)
  return email
}

test.describe("Intake", () => {
  test.afterAll(async ({ api }) => {
    const board = await api("board")
    for (const e of emails) await eraseByEmail(board, e)
  })

  test("visitor applies, board approves, applicant logs in and signs a SEPA mandate", async ({
    anon,
    as,
  }) => {
    const email = newApplicant("join")
    const since = Date.now()
    const lastName = `Tester ${uniq()}`
    const { page, errors } = await anon()
    await page.goto("/join")
    await page.getByRole("link", { name: /Recreatief lid worden/ }).click()
    await page.fill("#j-firstName", "Intake")
    await page.fill("#j-lastName", lastName)
    await page.fill("#j-email", email)

    // Required consents: submitting without ticking them must be blocked.
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await expect(page).not.toHaveURL(/submitted/)
    await expect(
      page.getByText("Je moet akkoord gaan om lid te worden.")
    ).toBeVisible()

    await tick(page, "j-consent-DATA_SHARING")
    await tick(page, "j-terms")
    await page.fill("#j-motivation", "E2E motivation")
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await expect(page).toHaveURL(/\/join\/submitted/)
    await expect(page.getByText("Aanmelding ontvangen")).toBeVisible()

    // Receipt mail goes out through the worker.
    await waitForMail(email, { since })

    // Board reviews it in the approvals queue.
    const board = await as("board")
    await board.page.goto("/admin/members/approvals")
    await board.page.getByRole("button", { name: lastName }).click()
    await expect(board.page.getByText("E2E motivation")).toBeVisible()
    const approvedAt = Date.now()
    await board.page.getByRole("button", { name: "Goedkeuren" }).click()
    await expect(
      board.page.getByRole("button", { name: lastName })
    ).toHaveCount(0)

    // Applicant is told, then logs in with a magic link requested from the UI.
    const decision = await waitForMail(email, { since: approvedAt })
    expect(decision.Subject.length).toBeGreaterThan(0)

    const loginSince = Date.now()
    await page.goto("/login")
    await page.fill("#email", email)
    await page.getByRole("button", { name: "Mail me een inloglink" }).click()
    await expect(page.getByText("Check je inbox")).toBeVisible()
    const loginMail = await getMail(
      (await waitForMail(email, { since: loginSince, subject: /Inloggen/ })).ID
    )
    await page.goto(linkMatching(loginMail, "/auth/callback"))
    await expect(page).toHaveURL(/\/dashboard|\/$/)
    await expect(
      page.getByText(/Goede(morgen|middag|navond)|Nog wakker/).first()
    ).toBeVisible()

    // The new member signs a SEPA mandate.
    await page.goto("/profile/mandate")
    const iban = makeIban()
    await page.fill("#mn-iban", iban)
    await page.fill("#mn-holder", "I. Tester")
    await tick(page, "mn-consent")
    await page.getByRole("button", { name: "Machtiging tekenen" }).click()
    await expect(page.getByText("Incasso is actief")).toBeVisible()
    await expect(page.getByText("Eerste incasso moet nog")).toBeVisible()
    expect(errors).toEqual([])
  })

  test("embedded sign-up form (?embed=1) submits and shows the confirmation", async ({
    anon,
    api,
  }) => {
    const email = newApplicant("embed")
    const { page, errors } = await anon()
    const board = await api("board")
    // Prefer a form with the mandate step (the e2e seed has one), so the embed also covers the SEPA part.
    const forms = (await board.get("/signup-forms")).items as {
      slug: string
      active: boolean
      mandateOnSignup: boolean
    }[]
    const active = forms.filter((f) => f.active)
    const slug: string | undefined = (
      active.find((f) => f.mandateOnSignup) ?? active[0]
    )?.slug
    await page.goto(slug ? `/join/${slug}?embed=1` : "/join?embed=1")
    // Embedded: no site chrome (header with login link).
    await expect(page.getByRole("link", { name: "Inloggen" })).toHaveCount(0)
    await page.fill("#j-firstName", "Embed")
    await page.fill("#j-lastName", "Frame")
    await page.fill("#j-email", email)
    for (const id of ["j-consent-DATA_SHARING", "j-terms"])
      if (await page.locator(`#${id}`).count()) await tick(page, id)
    if (await page.locator("#j-mandateIban").count()) {
      await page.fill("#j-mandateIban", makeIban())
      await page.fill("#j-mandateHolder", "I. Tester")
      await tick(page, "j-mandate-accept")
    }
    await page.getByRole("button", { name: "Aanmelding versturen" }).click()
    await expect(page).toHaveURL(/submitted/)
    await expect(page).toHaveURL(/embed=(1|true)/)
    expect(await findMember(board, email)).toMatchObject({
      status: "PENDING_APPROVAL",
    })
    expect(errors).toEqual([])
  })
  test("a form without a fixed membership type moves focus to the type picker when none is chosen (390px)", async ({
    anon,
    api,
  }) => {
    const board = await api("board")
    const slug = `e2e-pick-${uniq()}`.toLowerCase()
    const form = await board.post("/signup-forms", {
      slug,
      title: `E2E pick ${slug}`,
      tierId: null,
    })
    try {
      const { page, errors } = await anon("demo", { width: 390 })
      await page.goto(`/join/${slug}`)
      const picker = page.getByRole("radiogroup", { name: "Lidmaatschap" })
      await expect(picker).toBeVisible()
      await page.fill("#j-firstName", "Pick")
      await page.fill("#j-lastName", "Type")
      await page.fill("#j-email", newApplicant("pick"))
      for (const id of ["j-consent-DATA_SHARING", "j-terms"])
        if (await page.locator(`#${id}`).count()) await tick(page, id)
      // Submitting from the bottom of a phone screen: the error is far above, so focus has to take the visitor there.
      await page.getByRole("button", { name: "Aanmelding versturen" }).click()
      await expect(page).not.toHaveURL(/submitted/)
      await expect(page.getByText("Kies een lidmaatschap.")).toBeInViewport()
      await expect(picker.getByRole("radio").first()).toBeFocused()
      await expect(picker).toHaveAttribute("aria-invalid", "true")
      expect(errors).toEqual([])
    } finally {
      await board.call("DELETE", `/signup-forms/${form.id}`)
    }
  })
})
