import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { ocrAssetsPlugin } from "./vite/ocr-assets-plugin"
import { serviceWorkerPlugin } from "./vite/sw-plugin"

// Dev stack only: reach Mailpit's UI through the single published port.
const mailpit = process.env.VITE_MAILPIT_PROXY

const apiTarget = process.env.VITE_API_PROXY ?? "http://127.0.0.1:3000"

export default defineConfig({
  plugins: [react(), tailwindcss(), ocrAssetsPlugin(), serviceWorkerPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@memberadmin/contracts": path.resolve(
        import.meta.dirname,
        "../../packages/contracts/src/index.ts"
      ),
    },
  },
  // The contracts package is raw TypeScript source, not a built artifact.
  // Excluding it from pre-bundling means editing a schema hot-reloads here.
  optimizeDeps: { exclude: ["@memberadmin/contracts"] },
  server: {
    // Tenants are resolved from the hostname, so dev runs on
    // <slug>.localhost:5173 (browsers resolve *.localhost to loopback).
    // Loopback only: the dev server must never be reachable from the network.
    // In the compose `web-dev` service it must listen on 0.0.0.0 inside the
    // container; compose then publishes it on 127.0.0.1 only.
    host: process.env.VITE_DEV_HOST ?? "127.0.0.1",
    port: 5173,
    // `changeOrigin` stays false on purpose: the proxied request keeps
    // `Host: <slug>.localhost:5173`, which is what the API resolves the tenant
    // from. Pointing at localhost:3000 directly would send `Host: localhost`
    // and fail tenant resolution. Note the string shorthand
    // (`"/api": "http://..."`) implies `changeOrigin: true`, so the object
    // form is required.
    proxy: {
      "/api": { target: apiTarget, changeOrigin: false },
      "/provisioning": { target: apiTarget, changeOrigin: false },
      ...(mailpit
        ? { "/mailpit": { target: mailpit, changeOrigin: true, ws: true } }
        : {}),
    },
  },
})
