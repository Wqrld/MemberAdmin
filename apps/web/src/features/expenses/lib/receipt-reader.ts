/**
 * Reads a receipt in the browser to pre-fill amount and date. Loaded with a
 * dynamic `import()` the first time a receipt is added, so neither this module
 * nor Tesseract/pdf.js is ever part of the initial load.
 *
 *  - Photos: Tesseract.js (Dutch + English, LSTM) in its own Web Worker, with
 *    worker, WASM core and language data self-hosted (vite/ocr-assets-plugin.ts).
 *  - PDFs: the text layer via pdf.js in its worker; no OCR, so a scanned PDF
 *    without text simply yields nothing.
 *
 * Every failure resolves to null: the receipt is uploaded regardless, and the
 * member types the amount like they would have anyway.
 */
import ocrPaths from "virtual:ocr-assets"
import type { Worker as TesseractWorker } from "tesseract.js"
import { toJpeg } from "./images"
import { parseReceiptText, type ReceiptReading } from "./parse-receipt"

export type ReadPhase = "loading" | "reading"
export interface ReadProgress {
  phase: ReadPhase
  /** 0–1 */
  progress: number
}

interface ReadOptions {
  signal: AbortSignal
  onProgress?: (progress: ReadProgress) => void
  today?: Date
}

/** Members on a metered connection asked their browser to save data: no 6 MB model download. */
export function ocrAllowed(): boolean {
  const connection = (navigator as { connection?: { saveData?: boolean } })
    .connection
  return !connection?.saveData
}

export async function readReceipt(
  file: File,
  options: ReadOptions
): Promise<ReceiptReading | null> {
  const type = file.type.toLowerCase()
  let text: string | null = null
  try {
    if (type === "application/pdf") text = await readPdfText(file, options)
    else if (type.startsWith("image/") && ocrAllowed())
      text = await readImageText(file, options)
  } catch {
    return null
  }
  if (!text || options.signal.aborted) return null
  return parseReceiptText(text, { today: options.today ?? new Date() })
}

// --- Photos: Tesseract ---------------------------------------------------------------

let worker: Promise<TesseractWorker> | null = null
/** Jobs run one at a time, so progress always belongs to the job in front. */
let queue: Promise<unknown> = Promise.resolve()
let report: ((progress: ReadProgress) => void) | undefined

function tesseractWorker(): Promise<TesseractWorker> {
  if (!worker) {
    worker = import("tesseract.js/dist/tesseract.esm.min.js").then(
      ({ default: Tesseract }) =>
        Tesseract.createWorker(["nld", "eng"], Tesseract.OEM.LSTM_ONLY, {
          ...ocrPaths,
          // A blob: worker would break `script-src 'self'`; load the self-hosted file directly.
          workerBlobURL: false,
          // The files are immutable assets: HTTP + service-worker caching suffice.
          cacheMethod: "none",
          logger: (message) => {
            const reading = message.status === "recognizing text"
            report?.({
              phase: reading ? "reading" : "loading",
              progress: reading ? message.progress : 0,
            })
          },
          errorHandler: () => undefined,
        })
    )
    worker.catch(() => {
      worker = null
    })
  }
  return worker
}

/** Stops the OCR worker (cancel, or leaving the form). The next read starts a fresh one. */
export async function disposeReceiptReader(): Promise<void> {
  const current = worker
  worker = null
  if (current) await current.then((w) => w.terminate()).catch(() => undefined)
}

async function readImageText(
  file: File,
  { signal, onProgress }: ReadOptions
): Promise<string | null> {
  const job = queue.then(async () => {
    if (signal.aborted) return null
    report = onProgress
    onProgress?.({ phase: "loading", progress: 0 })
    // Phone photos are 12 MP; 2000 px is plenty for receipt text and much faster.
    const image = await toJpeg(file, 2000, 0.9)
    const tesseract = await tesseractWorker()
    if (signal.aborted) return null
    let onAbort = () => undefined as void
    const cancelled = new Promise<null>((resolve) => {
      onAbort = () => {
        // Tesseract jobs cannot be cancelled: stop the worker itself.
        void disposeReceiptReader()
        resolve(null)
      }
      signal.addEventListener("abort", onAbort, { once: true })
    })
    try {
      const result = await Promise.race([tesseract.recognize(image), cancelled])
      return result ? result.data.text : null
    } finally {
      signal.removeEventListener("abort", onAbort)
    }
  })
  queue = job
    .catch(() => undefined)
    .finally(() => {
      report = undefined
    })
  return job
}

// --- PDFs: pdf.js text layer -------------------------------------------------------------

async function readPdfText(
  file: File,
  { signal, onProgress }: ReadOptions
): Promise<string | null> {
  onProgress?.({ phase: "loading", progress: 0 })
  const [pdfjs, { default: workerSrc }] = await Promise.all([
    import("pdfjs-dist/build/pdf.mjs"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ])
  if (signal.aborted) return null
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // Text only: no image decoders (WASM) and no font loading needed.
    useWasm: false,
    disableFontFace: true,
    stopAtErrors: false,
  })
  const abort = () => void task.destroy()
  signal.addEventListener("abort", abort, { once: true })
  try {
    const doc = await task.promise
    const pages = Math.min(doc.numPages, 3)
    const lines: string[] = []
    for (let n = 1; n <= pages; n += 1) {
      onProgress?.({ phase: "reading", progress: (n - 1) / pages })
      const content = await (await doc.getPage(n)).getTextContent()
      let line = ""
      let lastY: number | null = null
      for (const item of content.items) {
        if (!("str" in item)) continue
        const y = item.transform[5] as number
        // A new baseline is a new line, even when pdf.js did not flag one.
        if (lastY !== null && Math.abs(y - lastY) > 2 && line) {
          lines.push(line)
          line = ""
        }
        line += line && item.str ? ` ${item.str}` : item.str
        lastY = y
        if (item.hasEOL) {
          lines.push(line)
          line = ""
          lastY = null
        }
      }
      if (line) lines.push(line)
    }
    return lines.join("\n")
  } finally {
    signal.removeEventListener("abort", abort)
    void task.destroy()
  }
}
