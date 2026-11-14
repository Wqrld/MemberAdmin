import { apiErrorSchema, type CreateTenantInput } from "@memberadmin/contracts"
import { ApiError } from "@/lib/api-client"

/**
 * `/provisioning` sits beside `/api`, not under it (there is no tenant yet),
 * so it cannot use the shared client's `/api` base.
 */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/provisioning${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
    })
  } catch {
    throw new ApiError({
      status: 0,
      code: "network_error",
      message: "Could not reach the server",
    })
  }
  if (!response.ok) {
    const retry = Number(response.headers.get("Retry-After"))
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      payload = undefined
    }
    const parsed = apiErrorSchema.safeParse(payload)
    throw new ApiError({
      status: response.status,
      code: parsed.success ? parsed.data.error.code : "unknown_error",
      message: parsed.success ? parsed.data.error.message : response.statusText,
      details: parsed.success ? parsed.data.error.details : undefined,
      requestId: parsed.success ? parsed.data.error.requestId : undefined,
      retryAfterSeconds: retry > 0 ? retry : undefined,
    })
  }
  return (await response.json()) as T
}

export function checkSlug(slug: string, signal?: AbortSignal) {
  return call<{ available: boolean }>(
    `/slug-availability?slug=${encodeURIComponent(slug)}`,
    signal ? { signal } : undefined
  )
}

export function provisionAssociation(input: CreateTenantInput) {
  return call<{ tenantId: string; hostname: string }>("", {
    method: "POST",
    body: JSON.stringify(input),
  })
}
