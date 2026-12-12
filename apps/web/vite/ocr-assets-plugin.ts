import { readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import type { Plugin } from "vite"

/**
 * Self-hosts what Tesseract.js needs to read receipt photos in the browser
 * (features/expenses), so nothing is ever fetched from its default CDN:
 *
 *   - the Tesseract.js worker script        ← npm `tesseract.js` (dist/worker.min.js)
 *   - the WASM core, LSTM-only builds        ← npm `tesseract.js-core` (*-lstm.wasm.js,
 *     plain/SIMD/relaxed-SIMD; the browser loads one, the WASM is inlined)
 *   - Dutch and English language data        ← npm `@tesseract.js-data/{nld,eng}`
 *     (4.0.0_best_int, gzipped, ~3 MB each: the files the CDN would serve)
 *
 * They are emitted under `/assets/ocr/<versions>/` (immutable caching, a new
 * path whenever a package version changes) and served from node_modules in
 * dev. The app reads the paths from `virtual:ocr-assets`. Nothing here is in
 * git or in the initial load; the files are fetched only when a member adds a
 * receipt photo. The pdf.js worker needs none of this: it is a `?url` import.
 */

const require = createRequire(import.meta.url)
const pkgDir = (name: string) =>
  path.dirname(require.resolve(`${name}/package.json`))
const pkgVersion = (name: string) =>
  (
    JSON.parse(
      readFileSync(path.join(pkgDir(name), "package.json"), "utf8")
    ) as { version: string }
  ).version

const VIRTUAL_ID = "virtual:ocr-assets"
const RESOLVED_ID = `\0${VIRTUAL_ID}`
const LANGS = ["nld", "eng"] as const
const MODEL = "4.0.0_best_int"
const CORE_FILES = [
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-relaxedsimd-lstm.wasm.js",
]

function manifest() {
  const engine = `tesseract-${pkgVersion("tesseract.js")}-core-${pkgVersion("tesseract.js-core")}`
  const lang = `lang-${LANGS.map((l) => `${l}${pkgVersion(`@tesseract.js-data/${l}`)}`).join("-")}-${MODEL}`
  const files = new Map<string, string>() // public path (no leading slash) → file on disk
  files.set(
    `assets/ocr/${engine}/worker.min.js`,
    path.join(pkgDir("tesseract.js"), "dist/worker.min.js")
  )
  for (const file of CORE_FILES)
    files.set(
      `assets/ocr/${engine}/core/${file}`,
      path.join(pkgDir("tesseract.js-core"), file)
    )
  for (const l of LANGS)
    files.set(
      `assets/ocr/${lang}/${l}.traineddata.gz`,
      path.join(pkgDir(`@tesseract.js-data/${l}`), MODEL, `${l}.traineddata.gz`)
    )
  return {
    files,
    paths: {
      workerPath: `/assets/ocr/${engine}/worker.min.js`,
      corePath: `/assets/ocr/${engine}/core`,
      langPath: `/assets/ocr/${lang}`,
    },
  }
}

export function ocrAssetsPlugin(): Plugin {
  const { files, paths } = manifest()
  return {
    name: "memberadmin:ocr-assets",
    resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_ID : undefined),
    load: (id) =>
      id === RESOLVED_ID
        ? `export default ${JSON.stringify(paths)}`
        : undefined,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get(
          (req.url ?? "").split("?")[0]!.replace(/^\//, "")
        )
        if (!file) return next()
        res.setHeader(
          "Content-Type",
          file.endsWith(".js") ? "text/javascript" : "application/octet-stream"
        )
        res.setHeader("Content-Length", statSync(file).size)
        res.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const [fileName, file] of files)
        this.emitFile({ type: "asset", fileName, source: readFileSync(file) })
    },
  }
}
