import { test, expect } from "./fixtures"
import { apiAs, type Api } from "./helpers/api"
import { eraseByEmail, uniq } from "./helpers/data"
import { TENANTS } from "./helpers/env"
import { getMail, linkMatching, waitForMail } from "./helpers/mail"
import { tick } from "./helpers/ui"

/**
 * Board handover on the second association, so the demo board keeps its roles.
 * ON_ACCEPTANCE: the outgoing treasurer loses the role only once the invitee accepted.
 */
const tag = uniq("ho")
const incoming = {
  email: `e2e-new-${tag}@e2e.test`.toLowerCase(),
  first: "Nina",
  last: `Incoming${tag}`,
}
const outgoing = {
  email: `e2e-old-${tag}@e2e.test`.toLowerCase(),
  first: "Olaf",
  last: `Outgoing${tag}`,
  id: "",
}

test.describe.serial("Board handover", () => {
  test.use({ baseURL: TENANTS.alfa.url, locale: "en-GB" })
  let board: Api
  let treasurerRoleId = ""
  let handoverId = ""
  const holders = async () =>
    (
      (await board.get(`/roles/${treasurerRoleId}/members?limit=100`))
        .items as any[]
    ).map((m) => m.id ?? m.memberId) as string[]

  test.beforeAll(async () => {
    board = await apiAs("alfaBoard")
    const roles = await board.get("/roles")
    treasurerRoleId = (roles.items as any[]).find(
      (r) => r.key === "treasurer"
    ).id
    const m = await board.post("/members", {
      firstName: outgoing.first,
      lastName: outgoing.last,
      email: outgoing.email,
      status: "ACTIVE",
      roleIds: [treasurerRoleId],
    })
    outgoing.id = m.id
  })

  test.afterAll(async () => {
    // Cancel anything still pending, then remove the throw-away people.
    const list = await board.get("/handovers")
    for (const h of (list.items ?? list) as any[])
      if (h.status === "PENDING")
        await board.call("POST", `/handovers/${h.id}/cancel`, {})
    await eraseByEmail(board, incoming.email)
    await eraseByEmail(board, outgoing.email)
  })

  test("board starts a handover; invitee accepts by email link and sees the admin navigation", async ({
    as,
    anon,
  }) => {
    const { page, errors } = await as("alfaBoard", { locale: "en-GB" })
    const since = Date.now()
    await page.goto("/admin/settings/board")
    await page.getByRole("button", { name: "Start a handover" }).first().click()
    await page.locator("#in-email-0").fill(incoming.email)
    await page.locator("#in-first-0").fill(incoming.first)
    await page.locator("#in-last-0").fill(incoming.last)
    await tick(page, `in-role-0-${treasurerRoleId}`)
    await page.getByRole("button", { name: "Next" }).click()
    await tick(page, `out-role-${treasurerRoleId}`)
    await tick(page, `out-m-${outgoing.id}`)
    await page.getByRole("button", { name: "Next" }).click()
    // "When everyone accepted" is the default and the safe choice.
    await page.getByRole("radio").first().check()
    await page.getByRole("button", { name: "Next" }).click()
    await page.getByRole("button", { name: "Create handover" }).click()
    await expect(
      page.getByText("Handover created, invitations sent")
    ).toBeVisible()
    await expect(
      page.getByText("0 of 1 invitations accepted").first()
    ).toBeVisible()

    const hs = await board.get("/handovers")
    const pending = ((hs.items ?? hs) as any[]).find(
      (h) => h.status === "PENDING"
    )
    handoverId = pending.id
    // Nothing is taken away before acceptance.
    expect(await holders()).toContain(outgoing.id)

    // The invitee gets an email and accepts through the link.
    const mail = await getMail(
      (await waitForMail(incoming.email, { since })).ID
    )
    const link = linkMatching(mail, "/invite/accept")
    const visitor = await anon("alfa", { locale: "en-GB" })
    await visitor.page.goto(link)
    await expect(visitor.page.getByText("Roles you will get")).toBeVisible()
    await visitor.page
      .getByRole("button", { name: "Accept invitation" })
      .click()
    // New account: signed in as a member with the treasurer role; the sidebar's area switch offers the admin area.
    await expect(
      visitor.page
        .getByText(`Still up, ${incoming.first}`)
        .or(visitor.page.getByText(new RegExp(`${incoming.first}$`)))
        .first()
    ).toBeVisible({ timeout: 30_000 })
    await visitor.page
      .getByRole("navigation", { name: "Switch between personal and admin" })
      .getByRole("link", { name: "Admin" })
      .click()
    await expect(visitor.page).toHaveURL(/\/admin/)
    await expect(
      visitor.page.getByRole("link", { name: "Invoices" }).first()
    ).toBeVisible()
    await visitor.page.goto("/admin/finance")
    await expect(visitor.page).toHaveURL(/\/admin\/finance/)
    expect(visitor.errors).toEqual([])

    // Handover completes on acceptance: the outgoing treasurer lost the role.
    await expect
      .poll(
        async () =>
          (await board.get(`/handovers/${handoverId}`)).status as string
      )
      .toBe("COMPLETED")
    expect(await holders()).not.toContain(outgoing.id)
    expect(errors).toEqual([])
  })

  test("a pending handover can be cancelled and nothing is taken away", async ({
    as,
  }) => {
    // Give the outgoing member the role back, start a second handover and cancel it in the UI.
    await board.patch(`/members/${outgoing.id}`, { roleIds: [treasurerRoleId] })
    const other = `e2e-new2-${tag}@e2e.test`
    const h = await board.post("/handovers", {
      incoming: [
        {
          email: other,
          firstName: "Piet",
          lastName: `Two${tag}`,
          roleIds: [treasurerRoleId],
        },
      ],
      outgoing: { roleIds: [treasurerRoleId], memberIds: [outgoing.id] },
      mode: "ON_ACCEPTANCE",
    })
    const { page } = await as("alfaBoard", { locale: "en-GB" })
    await page.goto("/admin/settings/board")
    await page.getByRole("button", { name: "Cancel handover" }).first().click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Cancel handover" })
      .click()
    await expect(page.getByText("Handover cancelled")).toBeVisible()
    expect((await board.get(`/handovers/${h.id}`)).status).toBe("CANCELLED")
    expect(await holders()).toContain(outgoing.id)
    await eraseByEmail(board, other)
  })
})
