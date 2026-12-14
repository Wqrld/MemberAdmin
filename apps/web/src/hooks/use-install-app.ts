import * as React from "react"
import {
  getInstallState,
  promptInstall,
  subscribeInstall,
  type InstallState,
} from "@/lib/pwa"

/**
 * What the "Install app" menu item should do right now:
 * `prompt` (browser dialog available), `ios` (show Add-to-Home-Screen steps),
 * `installed` or `unavailable` (show nothing).
 */
export function useInstallApp(): {
  state: InstallState
  install: () => Promise<boolean>
} {
  const state = React.useSyncExternalStore(
    subscribeInstall,
    getInstallState,
    (): InstallState => "unavailable"
  )
  return { state, install: promptInstall }
}
