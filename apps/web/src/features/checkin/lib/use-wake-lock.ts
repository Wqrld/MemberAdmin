import * as React from "react"

interface WakeLockSentinelLike {
  release(): Promise<void>
}
type WakeLockNavigator = Navigator & {
  wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> }
}

/**
 * Keeps the screen on while a ticket or the scanner is open: a phone that
 * dims mid-queue costs a fumble at the door. Best effort; browsers without
 * the API, or that refuse it, just behave as usual.
 */
export function useWakeLock(active = true) {
  React.useEffect(() => {
    if (!active) return
    const nav = navigator as WakeLockNavigator
    if (!nav.wakeLock) return
    let sentinel: WakeLockSentinelLike | null = null
    let disposed = false
    const acquire = () => {
      if (document.visibilityState !== "visible") return
      nav.wakeLock!.request("screen").then(
        (lock) => {
          if (disposed) void lock.release().catch(() => undefined)
          else sentinel = lock
        },
        () => undefined
      )
    }
    acquire()
    // The lock is dropped when the tab is hidden; take it again on return.
    document.addEventListener("visibilitychange", acquire)
    return () => {
      disposed = true
      document.removeEventListener("visibilitychange", acquire)
      void sentinel?.release().catch(() => undefined)
    }
  }, [active])
}
