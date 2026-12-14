import { execFileSync } from "node:child_process"
import { hfetch } from "./helpers/http"
import { API_URL, MAILPIT, WEB_PORT } from "./helpers/env"
import { ensureE2eData } from "./helpers/seed"

/**
 * Fails fast with a clear message if the dev stack is not up, clears the
 * login rate-limit counters (dev Redis on 56379 only - never the host Redis),
 * then creates or resets the data the specs rely on (`helpers/seed.ts`).
 */
export default async function globalSetup() {
  const checks: [string, string, Record<string, string>?][] = [
    ["API", `${API_URL}/api/tenant/bootstrap`, { host: "demo.localhost" }],
    [
      "API testalfa",
      `${API_URL}/api/tenant/bootstrap`,
      { host: "testalfa.localhost" },
    ],
    ["Vite", `http://127.0.0.1:${WEB_PORT}/`],
    ["Mailpit", `${MAILPIT}/api/v1/info`],
  ]
  for (const [name, url, headers] of checks) {
    const res = await hfetch(url, { headers }).catch(() => null)
    if (!res?.ok && !(name === "API testalfa" && res?.status === 404))
      throw new Error(`E2E prerequisite not reachable: ${name} (${url})`)
  }
  try {
    const keys = execFileSync(
      "redis-cli",
      ["-p", "56379", "--scan", "--pattern", "ratelimit:*"],
      {
        encoding: "utf8",
      }
    )
      .split("\n")
      .filter(Boolean)
    if (keys.length) execFileSync("redis-cli", ["-p", "56379", "del", ...keys])
  } catch {
    /* redis-cli optional */
  }
  // testalfa, demo sign-up forms and creditor details: created or reset on every run (helpers/seed.ts).
  await ensureE2eData()
}
