import type { FilePurpose, UploadedFile } from "@memberadmin/contracts"
import { ApiError } from "@/lib/api-client"

/**
 * Raw-bytes upload for public images (logo, banner, sponsor, images in a
 * campaign), private email attachments and expense receipts. The shared API client only speaks
 * JSON and the files API takes its metadata on the query string, so this
 * posts the `File` as the body.
 */
export async function uploadFile(
  file: File,
  purpose: Extract<
    FilePurpose,
    "LOGO" | "BANNER" | "SPONSOR" | "EMAIL_ATTACHMENT" | "RECEIPT"
  >,
  options: { isPublic?: boolean } = {}
): Promise<UploadedFile> {
  const params = new URLSearchParams({
    purpose,
    isPublic: String(options.isPublic ?? true),
    filename: file.name,
    contentType: file.type || "application/octet-stream",
  })
  let response: Response
  try {
    response = await fetch(`/api/files?${params}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    })
  } catch {
    throw new ApiError({
      status: 0,
      code: "network_error",
      message: "Could not reach the server",
    })
  }
  if (!response.ok) {
    let message = response.statusText
    let code = "unknown_error"
    try {
      const body = (await response.json()) as {
        error?: { code?: string; message?: string }
      }
      code = body.error?.code ?? code
      message = body.error?.message ?? message
    } catch {
      /* no envelope */
    }
    throw new ApiError({ status: response.status, code, message })
  }
  return (await response.json()) as UploadedFile
}
