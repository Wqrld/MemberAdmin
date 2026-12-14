/**
 * The only way the SPA talks to the API.
 *
 * Same-origin (the Vite proxy in dev, the ingress in production), so the
 * `ma_session` cookie is first-party and there is no CSRF token: the API relies
 * on `sameSite=lax` plus JSON-only bodies, which a cross-site form cannot send.
 */
import { apiErrorSchema } from "@memberadmin/contracts"

const BASE = "/api"

export interface ApiFieldError {
  path: string
  message: string
}

/** A non-2xx response, normalised from the `{ error: { code, message, … } }` envelope. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: ApiFieldError[]
  readonly requestId: string | undefined
  readonly retryAfterSeconds: number | undefined

  constructor(init: {
    status: number
    code: string
    message: string
    details?: ApiFieldError[] | undefined
    requestId?: string | undefined
    retryAfterSeconds?: number | undefined
  }) {
    super(init.message)
    this.name = "ApiError"
    this.status = init.status
    this.code = init.code
    this.details = init.details ?? []
    this.requestId = init.requestId
    this.retryAfterSeconds = init.retryAfterSeconds
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

/**
 * Side effects the client cannot perform itself because they need the router
 * and the query cache. Registered once at startup (see `app/providers.tsx`).
 */
export interface ApiHandlers {
  /** 401 on a request that needed a session: the session is gone. */
  onUnauthenticated: () => void
  /** 403 `mfa_required`: the session exists but the second factor is pending. */
  onMfaRequired: () => void
  /** 429: surfaced as a toast; the caller keeps its form filled. */
  onRateLimited: (error: ApiError) => void
}

let handlers: ApiHandlers | undefined

export function setApiHandlers(next: ApiHandlers): void {
  handlers = next
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | Date | undefined | null>
  body?: unknown
  signal?: AbortSignal | undefined
  /**
   * Skip the global 401/403 interception. Used by the sign-in flow itself,
   * where a 401 means "wrong credentials", not "your session expired".
   */
  intercept?: boolean
  /**
   * Let the service worker keep the response for offline use (GET only): the
   * agenda, the signed-in user, own tickets. It is deleted on sign-out. Never
   * set it for other people's data, such as the member register.
   */
  offline?: boolean
}

function buildUrl(path: string, query: RequestOptions["query"]): string {
  const url = `${BASE}${path}`
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue
    params.set(key, value instanceof Date ? value.toISOString() : String(value))
  }
  const search = params.toString()
  return search ? `${url}?${search}` : url
}

async function toApiError(response: Response): Promise<ApiError> {
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = undefined
  }
  // The body carries `error.retryAfterSeconds` (the contract schema strips it); the header is the fallback.
  const fromBody = (
    payload as { error?: { retryAfterSeconds?: unknown } } | undefined
  )?.error?.retryAfterSeconds
  const retryAfter = Number(
    typeof fromBody === "number"
      ? fromBody
      : response.headers.get("Retry-After")
  )
  const retryAfterSeconds =
    Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.ceil(retryAfter)
      : undefined

  const parsed = apiErrorSchema.safeParse(payload)
  if (parsed.success) {
    const { code, message, details, requestId } = parsed.data.error
    return new ApiError({
      status: response.status,
      code,
      message,
      details,
      requestId,
      retryAfterSeconds,
    })
  }
  // A proxy error page or an API that is down: there is no envelope to read.
  return new ApiError({
    status: response.status,
    code: response.status >= 500 ? "internal_error" : "unknown_error",
    message: response.statusText || "Request failed",
    retryAfterSeconds,
  })
}

async function request<T>(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { query, body, signal, intercept = true, offline = false } = options

  let response: Response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      credentials: "include",
      signal: signal ?? null,
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(offline && method === "GET" ? { "X-Offline-Cache": "1" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : null,
    })
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError")
      throw cause
    throw new ApiError({
      status: 0,
      code: "network_error",
      message: "Could not reach the server",
    })
  }

  if (!response.ok) {
    const error = await toApiError(response)
    if (error.status === 429) handlers?.onRateLimited(error)
    if (intercept) {
      if (error.status === 401) handlers?.onUnauthenticated()
      // Branch on `code`, never status alone: `requireAuth` answers 403 for a
      // half-open session, and that is not a logout.
      if (error.status === 403 && error.code === "mfa_required")
        handlers?.onMfaRequired()
    }
    throw error
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const api = {
  get: <T>(path: string, options?: Omit<RequestOptions, "body">) =>
    request<T>("GET", path, options),
  post: <T = void>(
    path: string,
    body?: unknown,
    options?: Omit<RequestOptions, "body">
  ) => request<T>("POST", path, { ...options, body }),
  put: <T = void>(
    path: string,
    body?: unknown,
    options?: Omit<RequestOptions, "body">
  ) => request<T>("PUT", path, { ...options, body }),
  patch: <T>(
    path: string,
    body?: unknown,
    options?: Omit<RequestOptions, "body">
  ) => request<T>("PATCH", path, { ...options, body }),
  delete: <T = void>(path: string, options?: RequestOptions) =>
    request<T>("DELETE", path, options),
}
