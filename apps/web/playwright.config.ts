import { defineConfig } from "@playwright/test"
import os from "node:os"
import path from "node:path"

/**
 * End-to-end suite. Needs the dev stack running on loopback (API :3000, Vite
 * :5173, worker, Mailpit :58025) and `npm run db:seed` done once (the `demo`
 * association); global setup adds `testalfa`, the demo sign-up forms and the
 * creditor details (`e2e/helpers/seed.ts`). Tests share seeded data, so they run serially in one worker.
 *
 * Browser: uses the Chromium already installed by an earlier Playwright
 * install (E2E_CHROMIUM overrides) so nothing is downloaded.
 */
const executablePath =
  process.env.E2E_CHROMIUM ??
  path.join(
    os.homedir(),
    ".cache/ms-playwright/chromium-1134/chrome-linux/chrome"
  )

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://demo.localhost:${process.env.E2E_WEB_PORT ?? 5173}`,
    headless: true,
    locale: "nl-NL",
    launchOptions: { executablePath },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  outputDir: "./e2e/.results",
})
