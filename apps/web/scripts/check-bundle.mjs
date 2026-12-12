#!/usr/bin/env node
// Bundle budget for the SPA (run after `vite build`). Fails when
//  - the entry chunk or the whole initial load (entry + modulepreloads + css)
//    exceeds its gzip budget,
//  - an admin/finance/... page chunk is part of the initial load (member
//    visitors must not download admin code), or
//  - route-level code splitting disappeared (too few lazy chunks).
// Current (2026-11): entry 112 KB gz, initial 301 KB gz, 200 chunks.
import { readFileSync, readdirSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { join } from "node:path"

const dist = new URL("../dist/", import.meta.url).pathname
const ENTRY_BUDGET = 135 * 1024
const INITIAL_BUDGET = 350 * 1024
const MIN_CHUNKS = 60
const ADMIN_CHUNK =
  /(^|\/)[\w-]*(admin|board|finance|billing|bank|campaign|import|debtors|audit|api-keys|settings)[\w-]*-[\w-]{8}\.js$/i

const html = readFileSync(join(dist, "index.html"), "utf8")
const initial = [
  ...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g),
].map((m) => m[1])
const gz = (file) => gzipSync(readFileSync(join(dist, file))).length
const kb = (n) => `${(n / 1024).toFixed(1)} KB`

const entry = initial.find((f) => /assets\/index-[^/]+\.js$/.test(f))
const errors = []
if (!entry) errors.push("no entry chunk found in dist/index.html")
const entrySize = entry ? gz(entry) : 0
const initialSize = initial.reduce((sum, f) => sum + gz(f), 0)
const chunks = readdirSync(join(dist, "assets")).filter((f) =>
  f.endsWith(".js")
)

if (entrySize > ENTRY_BUDGET)
  errors.push(`entry chunk ${kb(entrySize)} gz > budget ${kb(ENTRY_BUDGET)}`)
if (initialSize > INITIAL_BUDGET)
  errors.push(
    `initial load ${kb(initialSize)} gz > budget ${kb(INITIAL_BUDGET)}`
  )
// Shared lucide icon chunks are named after the icon (e.g. `settings-2-*.js` for
// the sidebar's Settings2 icon); they are not admin code.
const ICON_CHUNK = /(^|\/)settings-2-[\w-]{8}\.js$/
const leaked = initial.filter((f) => ADMIN_CHUNK.test(f) && !ICON_CHUNK.test(f))
if (leaked.length)
  errors.push(`admin chunks in the initial load: ${leaked.join(", ")}`)
if (chunks.length < MIN_CHUNKS)
  errors.push(
    `only ${chunks.length} JS chunks (< ${MIN_CHUNKS}): route-level splitting lost?`
  )
if (!chunks.some((f) => /^admin-overview-page-/.test(f)))
  errors.push("admin overview page is not a separate chunk")

console.log(
  `entry ${kb(entrySize)} gz (budget ${kb(ENTRY_BUDGET)}), initial ${kb(initialSize)} gz ` +
    `(budget ${kb(INITIAL_BUDGET)}), ${chunks.length} JS chunks`
)
if (errors.length) {
  for (const e of errors) console.error(`FAIL: ${e}`)
  process.exit(1)
}
