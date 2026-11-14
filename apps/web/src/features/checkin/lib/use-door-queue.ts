import * as React from "react"
import {
  doorQueue,
  onReplay,
  setDoorQueueOwner,
  type NewDoorAction,
  type QueuedDoorAction,
  type ReplayEvent,
} from "./scan-queue"

/**
 * The offline door queue for a component: how many actions wait, a way to add
 * one, and a callback for each replayed action (to update counters and tell
 * the person at the door what happened to a scan they made offline).
 */
export function useDoorQueue(
  memberId: string,
  onEvent: (event: ReplayEvent) => void
) {
  const [actions, setActions] = React.useState<QueuedDoorAction[]>([])
  const onEventRef = React.useRef(onEvent)
  React.useEffect(() => {
    onEventRef.current = onEvent
  }, [onEvent])

  React.useEffect(() => {
    setDoorQueueOwner(memberId)
    const queue = doorQueue()
    if (!queue) return
    let live = true
    const refresh = () => {
      void queue.pending().then(
        (items) => {
          if (live) setActions(items.map((item) => item.payload))
        },
        () => undefined
      )
    }
    const unsubscribe = queue.subscribe(refresh)
    // Items left from an earlier visit go out as soon as the scanner opens.
    if (navigator.onLine) void queue.flush().catch(() => undefined)
    return () => {
      live = false
      unsubscribe()
    }
  }, [memberId])

  React.useEffect(() => onReplay((event) => onEventRef.current(event)), [])

  const enqueue = React.useCallback(
    async (action: NewDoorAction) => {
      const queue = doorQueue()
      if (!queue) return false
      if (action.kind === "scan") {
        const waiting = await queue.pending()
        const duplicate = waiting.some(
          (item) =>
            item.payload.kind === "scan" &&
            item.payload.activityId === action.activityId &&
            item.payload.code === action.code
        )
        if (duplicate) return true
      }
      await queue.enqueue({
        ...action,
        by: memberId,
        at: new Date().toISOString(),
      } as QueuedDoorAction)
      return true
    },
    [memberId]
  )

  const flush = React.useCallback(() => {
    void doorQueue()
      ?.flush()
      .catch(() => undefined)
  }, [])

  return { actions, pending: actions.length, enqueue, flush }
}
