import { toast } from "sonner"
import { ApiError, isApiError } from "@/lib/api-client"
import { i18n } from "@/lib/i18n"

/**
 * A human message for any thrown value: the localised string for a known
 * `code`, otherwise the server's own (English) message, otherwise a generic one.
 */
export function errorMessage(error: unknown): string {
  const t = i18n.t.bind(i18n)
  if (!isApiError(error)) return t("common:errors.unknown")

  if (error.code === "rate_limited") {
    return error.retryAfterSeconds
      ? t("common:errors.rate_limited", { seconds: error.retryAfterSeconds })
      : t("common:errors.rate_limited_unknown")
  }
  if (i18n.exists(`common:errors.${error.code}`))
    return t(`common:errors.${error.code}`)
  // Fall back to the server's English text for codes not mapped yet, except for
  // opaque 5xx bodies where the generic line reads better.
  if (error.status >= 500 || !error.message)
    return t("common:errors.internal_error")
  return error.message
}

/** Mutation failures raise a toast; field-level failures go onto the form instead. */
export function toastError(error: unknown): void {
  toast.error(errorMessage(error))
}

/** Field errors from a `validation_failed` response, keyed by field path. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  return Object.fromEntries(
    error.details.map((detail) => [detail.path, detail.message])
  )
}
