/**
 * Receipt photos straight from a phone camera are 3–8 MB, sometimes HEIC.
 * Re-encoding them to a modest JPEG keeps the upload quick on venue wifi and
 * gets HEIC past the server's PNG/JPEG/WebP/GIF allow-list (where the browser
 * can decode it at all, i.e. Safari).
 */

/** What `POST /files` accepts for purpose RECEIPT. */
export const RECEIPT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024

const REENCODE_ABOVE_BYTES = 3 * 1024 * 1024

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file)
  } catch {
    // Older Safari: an <img> decodes formats createImageBitmap will not (HEIC).
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      return img
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

/** Draws the image no larger than `maxSide` and encodes it as JPEG. */
export async function toJpeg(
  file: Blob,
  maxSide: number,
  quality = 0.85
): Promise<Blob> {
  const image = await decode(file)
  const width = image.width
  const height = image.height
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext("2d")
  if (!context) throw new Error("canvas_unavailable")
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  if ("close" in image) image.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  )
  if (!blob) throw new Error("encode_failed")
  return blob
}

/**
 * The file to upload: PDFs and small accepted images unchanged; large or
 * unsupported images re-encoded. Throws `unsupported_type` / `too_large`
 * when there is nothing the server would take.
 */
export async function prepareReceiptUpload(file: File): Promise<File> {
  const type = file.type.toLowerCase()
  const accepted = RECEIPT_TYPES.includes(type)
  if (
    type === "application/pdf" ||
    (accepted && file.size <= REENCODE_ABOVE_BYTES)
  ) {
    if (file.size > MAX_RECEIPT_BYTES) throw new Error("too_large")
    return file
  }
  if (!type.startsWith("image/") && type !== "")
    throw new Error("unsupported_type")
  try {
    const jpeg = await toJpeg(file, 2400)
    const name = file.name.replace(/\.[^.]+$/, "") || "bon"
    return new File([jpeg], `${name}.jpg`, { type: "image/jpeg" })
  } catch {
    if (accepted && file.size <= MAX_RECEIPT_BYTES) return file
    throw new Error("unsupported_type")
  }
}
