/**
 * A small persistent queue for actions taken while offline, replayed when the
 * connection is back (for example door check-ins scanned with no signal).
 *
 * Items live in IndexedDB, so they survive a reload or a closed tab. `send` is
 * the only place that knows the API: it reports what happened and the queue
 * decides what to keep.
 *
 *   const queue = createOfflineQueue<{ code: string }>({
 *     name: "checkin",
 *     send: async (item) => {
 *       try { await api.post("/check-in", item); return "done" }
 *       catch (e) { return isNetworkError(e) ? "retry" : "drop" }
 *     },
 *   })
 *   await queue.enqueue({ code })   // returns at once, even offline
 *
 * Replays run on the browser's `online` event and every 30 s while items are
 * waiting. Order is preserved: the first item that must be retried stops the run.
 */
import { isApiError } from "@/lib/api-client"

export type SendResult = "done" | "retry" | "drop"

export interface QueuedItem<T> {
  id: string
  payload: T
  createdAt: number
  attempts: number
}

export interface OfflineQueue<T> {
  enqueue(payload: T): Promise<QueuedItem<T>>
  pending(): Promise<QueuedItem<T>[]>
  /** Replays now; resolves when the run stopped (queue empty or a retry is due). */
  flush(): Promise<void>
  /** Called with the number of waiting items after every change. */
  subscribe(listener: (pending: number) => void): () => void
  dispose(): void
}

/** True for "could not reach the server" and 5xx: worth trying again later. */
export function isRetryable(error: unknown): boolean {
  if (!isApiError(error)) return false
  return error.status === 0 || error.status >= 500 || error.status === 429
}

const DB_NAME = "ma-offline"
const STORE = "queue"
const REPLAY_INTERVAL_MS = 30_000

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "key" })
      store.createIndex("queue", "queue")
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

interface Row<T> extends QueuedItem<T> {
  key: string
  queue: string
}

function run<R>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<R>
): Promise<R> {
  return openDb().then(
    (db) =>
      new Promise<R>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode)
        const request = work(transaction.objectStore(STORE))
        transaction.oncomplete = () => {
          db.close()
          resolve(request.result)
        }
        transaction.onerror = () => {
          db.close()
          reject(transaction.error)
        }
      })
  )
}

export function createOfflineQueue<T>(options: {
  name: string
  send: (payload: T) => Promise<SendResult>
}): OfflineQueue<T> {
  const { name, send } = options
  const listeners = new Set<(pending: number) => void>()
  let flushing: Promise<void> | null = null

  const rows = async (): Promise<Row<T>[]> => {
    const all = await run(
      "readonly",
      (store) => store.index("queue").getAll(name) as IDBRequest<Row<T>[]>
    )
    return all.sort((a, b) => a.createdAt - b.createdAt)
  }
  const strip = ({ id, payload, createdAt, attempts }: Row<T>) => ({
    id,
    payload,
    createdAt,
    attempts,
  })
  const emit = async () => {
    const count = (await rows()).length
    listeners.forEach((listener) => listener(count))
  }

  const doFlush = async () => {
    for (const row of await rows()) {
      let result: SendResult
      try {
        result = await send(row.payload)
      } catch {
        result = "retry"
      }
      if (result === "retry") {
        await run("readwrite", (store) =>
          store.put({ ...row, attempts: row.attempts + 1 })
        )
        break
      }
      await run("readwrite", (store) => store.delete(row.key))
    }
    await emit()
  }

  const flush = () => {
    flushing ??= doFlush().finally(() => {
      flushing = null
    })
    return flushing
  }

  const onOnline = () => void flush().catch(() => undefined)
  window.addEventListener("online", onOnline)
  const timer = window.setInterval(() => {
    if (navigator.onLine) onOnline()
  }, REPLAY_INTERVAL_MS)

  return {
    async enqueue(payload) {
      const item: QueuedItem<T> = {
        id: crypto.randomUUID(),
        payload,
        createdAt: Date.now(),
        attempts: 0,
      }
      await run("readwrite", (store) =>
        store.put({ ...item, key: `${name}:${item.id}`, queue: name })
      )
      await emit()
      if (navigator.onLine) void flush().catch(() => undefined)
      return item
    },
    async pending() {
      return (await rows()).map(strip)
    },
    flush,
    subscribe(listener) {
      listeners.add(listener)
      void emit()
      return () => listeners.delete(listener)
    },
    dispose() {
      window.removeEventListener("online", onOnline)
      window.clearInterval(timer)
      listeners.clear()
    },
  }
}
