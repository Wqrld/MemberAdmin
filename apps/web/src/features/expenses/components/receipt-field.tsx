import * as React from "react"
import { Camera, CircleCheck, FileText, Upload } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useFeature } from "@/app/modules"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { uploadReceipt } from "../api"
import { prepareReceiptUpload } from "../lib/images"
import type { ReceiptReading } from "../lib/parse-receipt"
import { loadReceiptReader } from "../lib/reader-loader"

export interface ReceiptValue {
  id: string
  filename: string
  contentType: string
  /** Signed link (existing claims) or the upload's own link; may expire. */
  url: string | null
}

/** What the line did with a reading: filled something, found nothing, or had nothing empty to fill. */
export type ReadOutcome = "filled" | "nothing" | "kept"

type UploadState =
  | { status: "idle" }
  | { status: "uploading" }
  | { status: "error"; message: string; file: File | null }

type ReadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "reading"; progress: number }
  | { status: "nothing" }

/**
 * One receipt: take a photo or pick a file, upload it right away (private,
 * purpose RECEIPT), and meanwhile try to read amount and date from it in the
 * browser. Reading never blocks anything and can be stopped.
 */
export function ReceiptField({
  id,
  value,
  onChange,
  onRead,
  onBusyChange,
  invalid,
  describedBy,
  missingValues = true,
}: {
  id: string
  value: ReceiptValue | null
  onChange: (value: ReceiptValue) => void
  onRead: (reading: ReceiptReading) => ReadOutcome
  onBusyChange: (busy: boolean) => void
  invalid?: boolean
  describedBy?: string
  /** Amount or date still empty: only then is "nothing recognised" worth saying. */
  missingValues?: boolean
}) {
  const { t } = useTranslation("expenses")
  // OCR pre-fill is a release feature of its own (`receiptReader`).
  const canRead = useFeature("receiptReader")
  const cameraInput = React.useRef<HTMLInputElement>(null)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const [upload, setUpload] = React.useState<UploadState>({ status: "idle" })
  const [read, setRead] = React.useState<ReadState>({ status: "idle" })
  const [localUrl, setLocalUrl] = React.useState<string | null>(null)
  const readController = React.useRef<AbortController | null>(null)
  const attempt = React.useRef(0)
  const busy = React.useRef(false)

  // Latest callbacks without re-running effects.
  const callbacks = React.useRef({ onChange, onRead, onBusyChange })
  React.useEffect(() => {
    callbacks.current = { onChange, onRead, onBusyChange }
  })

  const setBusy = React.useCallback((next: boolean) => {
    if (busy.current === next) return
    busy.current = next
    callbacks.current.onBusyChange(next)
  }, [])

  React.useEffect(
    () => () => {
      attempt.current += 1
      readController.current?.abort()
      // A line removed mid-upload must not keep the form waiting.
      if (busy.current) callbacks.current.onBusyChange(false)
    },
    []
  )
  React.useEffect(
    () => () => {
      if (localUrl) URL.revokeObjectURL(localUrl)
    },
    [localUrl]
  )

  const startReading = async (file: File, controller: AbortController) => {
    setRead({ status: "loading" })
    try {
      const reader = await loadReceiptReader()
      const reading = await reader.readReceipt(file, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (controller.signal.aborted) return
          setRead(
            progress.phase === "reading"
              ? { status: "reading", progress: progress.progress }
              : { status: "loading" }
          )
        },
      })
      if (controller.signal.aborted) return
      const outcome = reading ? callbacks.current.onRead(reading) : "kept"
      setRead(
        outcome === "nothing" ? { status: "nothing" } : { status: "idle" }
      )
    } catch {
      if (!controller.signal.aborted) setRead({ status: "idle" })
    }
  }

  const handleFile = async (file: File) => {
    const mine = ++attempt.current
    readController.current?.abort()
    const controller = new AbortController()
    readController.current = controller
    setRead({ status: "idle" })
    setUpload({ status: "uploading" })
    setBusy(true)

    let prepared: File
    try {
      prepared = await prepareReceiptUpload(file)
    } catch (error) {
      if (mine !== attempt.current) return
      const code = error instanceof Error ? error.message : ""
      setUpload({
        status: "error",
        message:
          code === "too_large"
            ? t("receipt.tooLarge")
            : t("receipt.unsupported"),
        file: null,
      })
      setBusy(false)
      return
    }
    if (mine !== attempt.current) return
    setLocalUrl(
      prepared.type.startsWith("image/") ? URL.createObjectURL(prepared) : null
    )
    if (canRead) void startReading(prepared, controller)

    try {
      const uploaded = await uploadReceipt(prepared)
      if (mine !== attempt.current) return
      callbacks.current.onChange({
        id: uploaded.id,
        filename: uploaded.filename,
        contentType: uploaded.contentType,
        url: uploaded.url,
      })
      setUpload({ status: "idle" })
    } catch (error) {
      if (mine !== attempt.current) return
      setUpload({
        status: "error",
        message: t("receipt.uploadFailed", { reason: errorMessage(error) }),
        file: prepared,
      })
    } finally {
      if (mine === attempt.current) setBusy(false)
    }
  }

  const onPicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Clear so picking the same file again still fires a change.
    event.target.value = ""
    if (file) void handleFile(file)
  }

  const stopReading = () => {
    readController.current?.abort()
    setRead({ status: "idle" })
  }

  const uploading = upload.status === "uploading"
  const previewImage =
    localUrl ?? (value?.contentType.startsWith("image/") ? value.url : null)
  const hasReceipt = value !== null || uploading
  const filename = value?.filename

  const pickers = (compact: boolean) => (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant={compact ? "ghost" : "outline"}
        size={compact ? "sm" : "default"}
        disabled={uploading}
        onClick={() => cameraInput.current?.click()}
        aria-describedby={describedBy}
      >
        <Camera data-icon="inline-start" />
        {compact ? t("receipt.replace") : t("receipt.takePhoto")}
      </Button>
      <Button
        type="button"
        variant={compact ? "ghost" : "outline"}
        size={compact ? "sm" : "default"}
        disabled={uploading}
        onClick={() => fileInput.current?.click()}
        aria-describedby={describedBy}
      >
        <Upload data-icon="inline-start" />
        {t("receipt.chooseFile")}
      </Button>
    </div>
  )

  return (
    <div className="flex flex-col gap-2">
      {/* Camera first on a phone; the second picker also takes PDFs from a web shop. */}
      <input
        ref={cameraInput}
        id={id}
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-invalid={invalid || undefined}
        onChange={onPicked}
      />
      <input
        ref={fileInput}
        type="file"
        accept="image/*,application/pdf"
        className="sr-only"
        tabIndex={-1}
        onChange={onPicked}
      />

      {hasReceipt ? (
        <div
          className={cn(
            "flex items-center gap-3 rounded-lg border p-2",
            invalid && "border-destructive"
          )}
        >
          <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
            {previewImage ? (
              <img
                src={previewImage}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              <FileText className="size-6 text-muted-foreground" />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {filename ? (
              value?.url ? (
                <a
                  href={localUrl ?? value.url}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-sm font-medium underline-offset-4 hover:underline"
                >
                  {filename}
                </a>
              ) : (
                <span className="truncate text-sm font-medium">{filename}</span>
              )
            ) : null}
            <span
              className="flex items-center gap-1.5 text-sm text-muted-foreground"
              aria-live="polite"
            >
              {uploading ? (
                <>
                  <Spinner className="size-3.5" />
                  {t("receipt.uploading")}
                </>
              ) : (
                <>
                  <CircleCheck className="size-3.5" />
                  {t("receipt.uploaded")}
                </>
              )}
            </span>
            {pickers(true)}
          </div>
        </div>
      ) : (
        <>
          {pickers(false)}
          <p className="text-sm text-muted-foreground">{t("receipt.hint")}</p>
        </>
      )}

      {read.status === "loading" || read.status === "reading" ? (
        <div
          className="flex flex-col gap-1.5 rounded-lg bg-muted/50 p-2.5"
          aria-live="polite"
        >
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-1.5">
              <Spinner className="size-3.5" />
              {read.status === "reading"
                ? t("receipt.reading", {
                    percent: Math.round(read.progress * 100),
                  })
                : t("receipt.loadingReader")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={stopReading}
            >
              {t("receipt.stopReading")}
            </Button>
          </div>
          {read.status === "reading" ? (
            <Progress
              value={Math.round(read.progress * 100)}
              aria-label={t("receipt.label")}
            />
          ) : null}
        </div>
      ) : read.status === "nothing" && missingValues ? (
        <p className="text-sm text-muted-foreground">
          {t("receipt.nothingFound")}
        </p>
      ) : null}

      {upload.status === "error" ? (
        <div
          className="flex flex-wrap items-center gap-2 text-sm text-destructive"
          role="alert"
        >
          <span>{upload.message}</span>
          {upload.file ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => upload.file && void handleFile(upload.file)}
            >
              {t("receipt.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
