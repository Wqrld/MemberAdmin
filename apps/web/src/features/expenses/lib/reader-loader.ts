/**
 * Lazy handle on `receipt-reader`: the reader (and through it Tesseract and
 * pdf.js) is only downloaded once a member actually adds a receipt.
 */
type ReaderModule = typeof import("./receipt-reader")

let loaded: Promise<ReaderModule> | null = null

export function loadReceiptReader(): Promise<ReaderModule> {
  loaded ??= import("./receipt-reader")
  loaded.catch(() => {
    loaded = null
  })
  return loaded
}

/** Frees the OCR worker if it was ever started; downloads nothing otherwise. */
export function releaseReceiptReader(): void {
  void loaded?.then((reader) => reader.disposeReceiptReader())
}
