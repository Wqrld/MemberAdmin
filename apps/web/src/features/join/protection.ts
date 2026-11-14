import * as React from "react"
import type { SignupChallengeResponse } from "@memberadmin/contracts"
import { api } from "@/lib/api-client"
import { solveRange, type PowChallenge } from "./pow"

export interface SignupProof {
  token: string
  number: number
}

type State = "loading" | "ready" | "error"

/** Solves in slices on the main thread when workers are unavailable. */
function solveOnMainThread(c: PowChallenge): Promise<number | null> {
  return new Promise((resolve) => {
    const slice = 4000
    let from = 0
    const step = () => {
      const found = solveRange(c, from, Math.min(from + slice, c.maxNumber))
      if (found !== null) return resolve(found)
      from += slice + 1
      if (from > c.maxNumber) return resolve(null)
      setTimeout(step, 0)
    }
    step()
  })
}

export function solve(c: PowChallenge): Promise<number | null> {
  if (typeof Worker === "undefined") return solveOnMainThread(c)
  return new Promise((resolve) => {
    let worker: Worker
    try {
      worker = new Worker(new URL("./pow.worker.ts", import.meta.url), {
        type: "module",
      })
    } catch {
      resolve(solveOnMainThread(c))
      return
    }
    worker.onmessage = (event: MessageEvent<{ number: number | null }>) => {
      worker.terminate()
      resolve(event.data.number)
    }
    worker.onerror = () => {
      worker.terminate()
      resolve(solveOnMainThread(c))
    }
    worker.postMessage(c)
  })
}

/**
 * Fetches the signed form token when the form is shown and solves its
 * proof-of-work in the background. `getProof()` resolves when the proof is
 * ready and the server's minimum fill time has passed (it waits instead of
 * making a fast typist fail). `refresh()` starts over after the server
 * refused a token.
 */
export function useSignupProtection(formSlug: string | undefined) {
  const [state, setState] = React.useState<State>("loading")
  const proof = React.useRef<Promise<SignupProof> | null>(null)
  const generation = React.useRef(0)

  const begin = React.useCallback(() => {
    const mine = ++generation.current
    proof.current = (async () => {
      const c = await api.post<SignupChallengeResponse>(
        "/signup-forms/protection",
        formSlug ? { formSlug } : {},
        { intercept: false }
      )
      const receivedAt = Date.now()
      const number = await solve(c)
      if (number === null) throw new Error("pow unsolved")
      // The server stamped the token before we received it, so counting from receipt is always enough.
      const wait = c.minFillMs + 250 - (Date.now() - receivedAt)
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      return { token: c.token, number }
    })()
    proof.current.then(
      () => generation.current === mine && setState("ready"),
      () => generation.current === mine && setState("error")
    )
  }, [formSlug])

  // The first run is "loading" already; only an explicit refresh resets the state.
  React.useEffect(() => {
    begin()
  }, [begin])

  const refresh = React.useCallback(() => {
    setState("loading")
    begin()
  }, [begin])

  const getProof = React.useCallback(
    () => proof.current ?? Promise.reject(new Error("no proof")),
    []
  )

  return {
    state,
    getProof,
    refresh,
  }
}
