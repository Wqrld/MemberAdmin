/**
 * Progressive-web-app plumbing: service worker registration, the update prompt,
 * the install event, and the rules for what offline data may outlive a session.
 *
 * Offline data lives in one Cache Storage entry (`data-v1`, filled by `sw/sw.js`
 * for requests that pass `offline: true` to the api client). It belongs to one
 * member on one device, so it is deleted on sign-out and whenever the owner
 * (tenant + member) changes.
 */
import i18n from "i18next"
import { toast } from "sonner"

const DATA_CACHE = "data-v1"
const OWNER_KEY = "ma:offline-owner"

/** Deletes everything the service worker saved about the person. Safe to call anywhere. */
export async function clearOfflineData(): Promise<void> {
  try {
    localStorage.removeItem(OWNER_KEY)
  } catch {
    // storage blocked: nothing to forget
  }
  if (typeof caches === "undefined") return
  try {
    await caches.delete(DATA_CACHE)
  } catch {
    // not secure context / blocked: nothing was stored either
  }
}

/**
 * Declares who the saved data belongs to. A different owner (another member
 * signing in on this device, a different association behind the same origin)
 * wipes it first, so one person's agenda is never shown to the next.
 */
export function bindOfflineData(owner: string): void {
  let previous: string | null
  try {
    previous = localStorage.getItem(OWNER_KEY)
    if (previous !== owner) localStorage.setItem(OWNER_KEY, owner)
  } catch {
    return
  }
  if (previous !== null && previous !== owner) {
    if (typeof caches !== "undefined") void caches.delete(DATA_CACHE)
  }
}

// --- Service worker -----------------------------------------------------------

let updateRequested = false

function promptForUpdate(worker: ServiceWorker): void {
  toast(i18n.t("pwa.update.available"), {
    id: "pwa-update",
    duration: Infinity,
    action: {
      label: i18n.t("pwa.update.refresh"),
      onClick: () => {
        updateRequested = true
        worker.postMessage({ type: "SKIP_WAITING" })
      },
    },
  })
}

/**
 * Registers `/sw.js` in production builds only: a dev server has no precache
 * list, and a worker caching hot-reloaded modules is a debugging trap.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((registration) => {
        // A waiting worker from an earlier visit: offer it straight away.
        if (registration.waiting && navigator.serviceWorker.controller) {
          promptForUpdate(registration.waiting)
        }
        registration.addEventListener("updatefound", () => {
          const incoming = registration.installing
          incoming?.addEventListener("statechange", () => {
            if (
              incoming.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              promptForUpdate(incoming)
            }
          })
        })
        // Installed apps stay open for days: look for a new version when they come back.
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible")
            void registration.update().catch(() => undefined)
        })
      })
      .catch(() => undefined)
  })

  // Reload only for an update the person asked for. The first install also
  // "changes" the controller (clients.claim) and must not reload the page.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updateRequested) window.location.reload()
  })
}

// --- Install prompt -----------------------------------------------------------

/** Chromium's install event; not in lib.dom. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let installed = false
const installListeners = new Set<() => void>()
const notifyInstall = () => installListeners.forEach((listener) => listener())

/** Must run before React mounts: the browser fires the event once, early. */
export function captureInstallPrompt(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault() // keep the mini-infobar quiet; we offer it in the menu
    deferredPrompt = event as BeforeInstallPromptEvent
    notifyInstall()
  })
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null
    installed = true
    notifyInstall()
  })
}

export function subscribeInstall(listener: () => void): () => void {
  installListeners.add(listener)
  return () => installListeners.delete(listener)
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** iPhone, iPad (also when it pretends to be a Mac) and iPod: Safari has no install event. */
export function isIosDevice(): boolean {
  const ua = navigator.userAgent
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  )
}

export type InstallState = "unavailable" | "prompt" | "ios" | "installed"

export function getInstallState(): InstallState {
  if (installed || isStandalone()) return "installed"
  if (deferredPrompt) return "prompt"
  if (isIosDevice()) return "ios"
  return "unavailable"
}

/** Shows the browser's install dialog. Resolves true when the person accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferredPrompt
  if (!event) return false
  await event.prompt()
  const { outcome } = await event.userChoice
  deferredPrompt = null // a prompt event can be used once
  notifyInstall()
  return outcome === "accepted"
}
