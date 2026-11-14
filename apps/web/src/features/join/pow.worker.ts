import { solveRange, type PowChallenge } from "./pow"

/** Runs the proof-of-work off the main thread so typing stays smooth on slow phones. */
self.onmessage = (event: MessageEvent<PowChallenge>) => {
  const c = event.data
  self.postMessage({ number: solveRange(c, 0, c.maxNumber) })
}
