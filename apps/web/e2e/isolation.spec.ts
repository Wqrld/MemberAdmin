import { test, expect } from "./fixtures"
import { Api } from "./helpers/api"
import { TENANTS } from "./helpers/env"

test.describe("Tenant isolation", () => {
  test("a demo session is anonymous on the second association", async ({
    as,
    api,
  }) => {
    const demo = await as("board")
    await demo.page.goto("/admin/members")
    await expect(
      demo.page.getByRole("heading", { name: "Leden" })
    ).toBeVisible()

    // Same browser, other hostname: the session cookie is host-only and never sent.
    await demo.page.goto(`${TENANTS.alfa.url}/admin/members`)
    await expect(demo.page).toHaveURL(/\/login/)
    await expect(
      demo.page.getByText("Test Vereniging Alfa").first()
    ).toBeVisible()
    const cookies = await demo.ctx.cookies(TENANTS.alfa.url)
    expect(cookies).toEqual([])
    const me = await demo.page.request.get(`${TENANTS.alfa.url}/api/auth/me`)
    expect(me.status()).toBe(401)

    // The demo session token replayed against the second association's host is refused too.
    const demoApi = await api("board")
    const replay = new Api("alfa", demoApi.cookie)
    for (const path of [
      "/auth/me",
      "/members",
      "/billing/invoices",
      "/finance/overview",
    ]) {
      const r = await replay.call("GET", path)
      expect([401, 403], `${path} -> ${r.status}`).toContain(r.status)
      expect(JSON.stringify(r.body)).not.toContain("demo.test")
    }
    // Public activity listing is anonymous by design, but it must hold the second association's data only.
    const demoTitles = (
      (await demoApi.get("/activities?limit=100")).items as any[]
    ).map((a) => a.title)
    const pub = await replay.call("GET", "/activities?limit=100")
    expect(pub.status).toBe(200)
    for (const a of (pub.body as any).items as any[])
      expect(demoTitles).not.toContain(a.title)
  })

  test("ids from one association are 404 on the other", async ({ api }) => {
    const demo = await api("board")
    const alfa = await api("alfaBoard")
    const demoMember = (await demo.get("/members?q=lid0@demo.test")).items[0]
    const alfaMember = (await alfa.get("/members?q=anna@testalfa.test"))
      .items[0]
    expect(demoMember).toBeTruthy()
    expect(alfaMember).toBeTruthy()

    expect((await alfa.call("GET", `/members/${demoMember.id}`)).status).toBe(
      404
    )
    expect((await demo.call("GET", `/members/${alfaMember.id}`)).status).toBe(
      404
    )
    // Writes do not cross either.
    expect(
      (
        await alfa.call("PATCH", `/members/${demoMember.id}`, {
          city: "Hacked",
        })
      ).status
    ).toBe(404)
    expect(
      (await alfa.call("POST", `/members/${demoMember.id}/trash`, {})).status
    ).toBe(404)

    const demoInvoices = await demo.get("/billing/invoices?limit=1")
    if (demoInvoices.items.length) {
      expect(
        (
          await alfa.call(
            "GET",
            `/billing/invoices/${demoInvoices.items[0].id}`
          )
        ).status
      ).toBe(404)
    }
    const demoActivities = await demo.get("/activities?limit=1")
    if ((demoActivities.items ?? []).length) {
      expect(
        (await alfa.call("GET", `/activities/${demoActivities.items[0].id}`))
          .status
      ).toBe(404)
    }
    // Lists never leak.
    const alfaList = await alfa.get("/members?limit=100")
    expect(
      (alfaList.items as any[]).every((m) => !m.email.endsWith("@demo.test"))
    ).toBe(true)
  })

  test("each association has its own branding", async ({ anon }) => {
    const demo = await anon("demo")
    const alfa = await anon("alfa")
    await demo.page.goto("/")
    await alfa.page.goto("/")
    await expect(demo.page.getByText("U.S.V. Demo").first()).toBeVisible()
    await expect(
      alfa.page.getByText("Test Vereniging Alfa").first()
    ).toBeVisible()
    await expect(alfa.page.getByText("U.S.V. Demo")).toHaveCount(0)
    const [a, b] = [
      await demo.page.evaluate(
        () =>
          getComputedStyle(document.documentElement).getPropertyValue(
            "--brand-solid"
          ) ||
          getComputedStyle(document.documentElement).getPropertyValue(
            "--primary"
          )
      ),
      await alfa.page.evaluate(
        () =>
          getComputedStyle(document.documentElement).getPropertyValue(
            "--brand-solid"
          ) ||
          getComputedStyle(document.documentElement).getPropertyValue(
            "--primary"
          )
      ),
    ]
    expect(a.trim()).not.toBe("")
    expect(a.trim()).not.toBe(b.trim())
    expect(demo.errors).toEqual([])
    expect(alfa.errors).toEqual([])
  })
})
