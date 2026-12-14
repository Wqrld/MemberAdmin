import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import type { Plugin } from "vite"

/**
 * Emits `sw/sw.js` as `/sw.js` with the app shell's file list filled in.
 *
 * Only the entry chunks, their static imports and their CSS are precached; lazy
 * route chunks and fonts are cached the first time they are used (see sw.js).
 * Precaching everything would make every first visit download the admin area.
 * `BUILD` is a hash of the list: file names are content-hashed, so any code
 * change yields a new service worker and with it the update prompt.
 */
export function serviceWorkerPlugin(): Plugin {
  const source = path.resolve(import.meta.dirname, "../sw/sw.js")
  return {
    name: "memberadmin:service-worker",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const files = new Set<string>()
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk" || !item.isEntry) continue
        files.add(item.fileName)
        item.imports.forEach((file) => files.add(file))
        item.viteMetadata?.importedCss.forEach((file) => files.add(file))
      }
      const precache = [...files].sort().map((file) => `/${file}`)
      const build = createHash("sha1")
        .update(precache.join("\n"))
        .digest("hex")
        .slice(0, 12)

      const code = readFileSync(source, "utf8")
        .replace("/*__PRECACHE__*/ []", JSON.stringify(precache))
        .replace("/*__BUILD__*/ 'dev'", JSON.stringify(build))
      this.emitFile({ type: "asset", fileName: "sw.js", source: code })
    },
  }
}
