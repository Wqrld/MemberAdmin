/**
 * Door actions taken without a connection (sports-hall basements, festival
 * fields), kept in IndexedDB and replayed when the network is back.
 *
 * One queue for the whole app, not per activity, so a scan saved at one door
 * still goes out after the trainer has moved on to another page. Scans are
 * idempotent server-side (a replayed scan that did arrive the first time
 * answers ALREADY_CHECKED_IN), so "retry until it lands" is safe. Guest
 * counter changes are relative; one that reached the server just before the
 * connection dropped can be counted twice, which is fine for a head count.
 *
 * Items carry the member who made them: a different person signing in on the
 * same phone never sends someone else's scans under their own name.
 */
import type { CheckInResult, CheckInTotals } from "@memberadmin/contracts"
import { isApiError } from "@/lib/api-client"
import {
  createOfflineQueue,
  isRetryable,
  type OfflineQueue,
  type SendResult,
} from "@/lib/offline-queue"
import { scanRequest, walkInRequest } from "../api"

export type QueuedDoorAction =
  | {
      kind: "scan"
      activityId: string
      code: string
      by: string
      at: string
    }
  | {
      kind: "guests"
      activityId: string
      delta: number
      by: string
      at: string
    }

/** What a component hands in; the queue stamps who and when. */
export type NewDoorAction =
  | { kind: "scan"; activityId: string; code: string }
  | { kind: "guests"; activityId: string; delta: number }

export type ReplayEvent =
  | {
      action: QueuedDoorAction
      ok: true
      result?: CheckInResult
      totals: CheckInTotals
    }
  | { action: QueuedDoorAction; ok: false; error: unknown }

let queue: OfflineQueue<QueuedDoorAction> | null = null
let owner: string | null = null
const listeners = new Set<(event: ReplayEvent) => void>()

function emit(event: ReplayEvent) {
  listeners.forEach((listener) => listener(event))
}

/** Signed out or second factor pending: keep the item until the session is back. */
function needsSession(error: unknown): boolean {
  return (
    isApiError(error) &&
    (error.status === 401 ||
      (error.status === 403 && error.code === "mfa_required"))
  )
}

async function send(action: QueuedDoorAction): Promise<SendResult> {
  if (!owner) return "retry"
  if (action.by !== owner) return "drop"
  try {
    if (action.kind === "scan") {
      const result = await scanRequest(
        action.activityId,
        { code: action.code },
        { intercept: false }
      )
      emit({ action, ok: true, result, totals: result.totals })
    } else {
      const totals = await walkInRequest(action.activityId, action.delta, {
        intercept: false,
      })
      emit({ action, ok: true, totals })
    }
    return "done"
  } catch (error) {
    if (isRetryable(error) || needsSession(error)) return "retry"
    emit({ action, ok: false, error })
    return "drop"
  }
}

/** Created on first use (the scanner), then lives as long as the page. */
export function doorQueue(): OfflineQueue<QueuedDoorAction> | null {
  if (typeof indexedDB === "undefined") return null
  queue ??= createOfflineQueue<QueuedDoorAction>({ name: "checkin", send })
  return queue
}

export function setDoorQueueOwner(memberId: string) {
  owner = memberId
}

export function onReplay(listener: (event: ReplayEvent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** "Could not reach the server": worth saving and sending later. */
export function shouldQueue(error: unknown): boolean {
  return isRetryable(error)
}
