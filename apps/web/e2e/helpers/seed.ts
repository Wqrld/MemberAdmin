import { ALL_MODULES_ON } from "@memberadmin/contracts"
import { apiAs } from "./api"
import { makeIban } from "./data"
import { hfetch } from "./http"
import { API_URL, PERSONAS, TENANTS } from "./env"

/**
 * Brings the database to the state the specs assume, on top of `npm run db:seed`
 * (which creates only `demo`). Idempotent: runs before every suite, creates
 * what is missing and resets the settings specs depend on.
 *
 * - `testalfa`: a second association, English, every module on, board member
 *   anna@testalfa.test (provisioned through the self-service endpoint).
 * - `demo`: SEPA creditor details, and two sign-up forms:
 *   `recreatief-lid-worden` (plain, optional DATA_SHARING consent) and
 *   `volledig-lid-worden` (with the SEPA mandate step).
 */
export async function ensureE2eData() {
  await ensureAlfa()
  await ensureDemo()
}

async function ensureAlfa() {
  const alfa = TENANTS.alfa
  const bootstrap = await hfetch(`${API_URL}/api/tenant/bootstrap`, {
    headers: { host: alfa.host },
  })
  if (bootstrap.status === 404) {
    const res = await hfetch(`${API_URL}/provisioning`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: alfa.slug,
        name: "Test Vereniging Alfa",
        contactEmail: `bestuur@${alfa.slug}.test`,
        ownerEmail: PERSONAS.alfaBoard.email,
        ownerFirstName: "Anna",
        ownerLastName: "Alfa",
      }),
    })
    if (!res.ok)
      throw new Error(
        `e2e seed: provisioning ${alfa.slug} failed (${res.status}): ${await res.text()}`
      )
  } else if (!bootstrap.ok) {
    throw new Error(
      `e2e seed: bootstrap for ${alfa.host} answered ${bootstrap.status}`
    )
  }
  const board = await apiAs("alfaBoard")
  await board.patch("/settings", {
    name: "Test Vereniging Alfa",
    locale: "en-GB",
  })
  await board.put("/settings/modules", { modules: ALL_MODULES_ON })
}

type Tier = { id: string; name: string }
type Form = { id: string; slug: string }

const DEMO_FORMS = [
  {
    slug: "recreatief-lid-worden",
    title: "Recreatief lid worden",
    tier: "Recreatief lidmaatschap",
    mandateOnSignup: false,
    consents: [
      {
        purpose: "DATA_SHARING",
        label:
          "Ik geef toestemming voor het delen van mijn gegevens met de bond",
        required: false,
      },
    ],
  },
  {
    slug: "volledig-lid-worden",
    title: "Volledig lid worden",
    tier: "Volledig lidmaatschap",
    mandateOnSignup: true,
    consents: [],
  },
] as const

async function ensureDemo() {
  const board = await apiAs("board")
  const billing = await board.get("/settings/billing")
  if (
    !billing.creditorId ||
    !billing.creditorName ||
    !billing.creditorIbanMasked
  )
    await board.put("/settings/billing", {
      creditorId: "NL69ZZZ123456780000",
      creditorName: "U.S.V. Demo",
      creditorIban: makeIban("INGB"),
    })

  const tiersRes = await board.get("/tiers")
  const tiers = (tiersRes.items ?? tiersRes) as Tier[]
  const forms = (await board.get("/signup-forms")).items as Form[]
  for (const spec of DEMO_FORMS) {
    const tier = tiers.find((t) => t.name === spec.tier)
    if (!tier)
      throw new Error(
        `e2e seed: demo has no tier "${spec.tier}"; run npm run db:seed first`
      )
    const body = {
      title: spec.title,
      tierId: tier.id,
      mandateOnSignup: spec.mandateOnSignup,
      paymentOnSignup: false,
      requiresApproval: null,
      consents: spec.consents,
      active: true,
    }
    const existing = forms.find((f) => f.slug === spec.slug)
    if (existing) await board.patch(`/signup-forms/${existing.id}`, body)
    else await board.post("/signup-forms", { slug: spec.slug, ...body })
  }
}
