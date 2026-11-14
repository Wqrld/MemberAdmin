import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import { Providers } from "@/app/providers"
import { initI18n } from "@/lib/i18n"
import { captureInstallPrompt, registerServiceWorker } from "@/lib/pwa"

// The browser fires `beforeinstallprompt` once and early, so listen before React mounts.
captureInstallPrompt()
registerServiceWorker()

// Strings first: the bootstrap gate's own loading and error screens are translated.
void initI18n().then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Providers />
    </StrictMode>
  )
})
