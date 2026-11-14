import * as React from "react"
import QrScanner from "qr-scanner"
import { CameraOff, Flashlight, FlashlightOff } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

type CameraState = "starting" | "running" | "denied" | "missing" | "failed"

function classify(error: unknown): CameraState {
  const text =
    error instanceof Error ? `${error.name} ${error.message}` : String(error)
  if (/NotAllowed|Permission|denied|Security/i.test(text)) return "denied"
  if (/NotFound|not found|no camera|Overconstrained/i.test(text))
    return "missing"
  return "failed"
}

/**
 * The phone camera as a QR reader (`qr-scanner`: BarcodeDetector where the
 * browser has it, a worker otherwise). Back camera, paused while a result is
 * on screen so one code is not read ten times, and plain words when there is
 * no camera or permission was refused: the typed-code and name fallbacks sit
 * right below it.
 */
export function CameraScanner({
  paused,
  onCode,
  className,
}: {
  paused: boolean
  onCode: (code: string) => void
  className?: string
}) {
  const { t } = useTranslation("checkin")
  const videoRef = React.useRef<HTMLVideoElement>(null)
  const scannerRef = React.useRef<QrScanner | null>(null)
  const onCodeRef = React.useRef(onCode)
  const [state, setState] = React.useState<CameraState>("starting")
  const [hasFlash, setHasFlash] = React.useState(false)
  const [flashOn, setFlashOn] = React.useState(false)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    onCodeRef.current = onCode
  }, [onCode])

  React.useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    setState("starting")
    const scanner = new QrScanner(
      video,
      (result) => onCodeRef.current(result.data),
      {
        returnDetailedScanResult: true,
        preferredCamera: "environment",
        maxScansPerSecond: 8,
      }
    )
    scannerRef.current = scanner
    QrScanner.hasCamera()
      .then(async (available) => {
        if (cancelled) return
        if (!available) {
          setState("missing")
          return
        }
        await scanner.start()
        if (cancelled) return
        setState("running")
        setHasFlash(await scanner.hasFlash().catch(() => false))
      })
      .catch((error: unknown) => {
        if (!cancelled) setState(classify(error))
      })
    return () => {
      cancelled = true
      scanner.destroy()
      scannerRef.current = null
    }
  }, [attempt])

  React.useEffect(() => {
    const scanner = scannerRef.current
    if (!scanner || state !== "running") return
    if (paused) void scanner.pause()
    else void scanner.start().catch(() => undefined)
  }, [paused, state])

  const toggleFlash = async () => {
    const scanner = scannerRef.current
    if (!scanner) return
    await scanner.toggleFlash().catch(() => undefined)
    setFlashOn(scanner.isFlashOn())
  }

  const problem =
    state === "denied" || state === "missing" || state === "failed"

  return (
    <div
      className={cn(
        "relative aspect-square w-full overflow-hidden rounded-2xl bg-black",
        className
      )}
    >
      <video
        ref={videoRef}
        className={cn("size-full object-cover", problem && "invisible")}
        muted
        playsInline
        aria-label={t("scan.camera.label")}
      />
      {state === "running" ? (
        <>
          {/* The aiming frame: four corners read as "put it here". */}
          <div aria-hidden className="pointer-events-none absolute inset-[14%]">
            <span className="absolute top-0 left-0 size-10 rounded-tl-2xl border-t-4 border-l-4 border-white/90" />
            <span className="absolute top-0 right-0 size-10 rounded-tr-2xl border-t-4 border-r-4 border-white/90" />
            <span className="absolute bottom-0 left-0 size-10 rounded-bl-2xl border-b-4 border-l-4 border-white/90" />
            <span className="absolute right-0 bottom-0 size-10 rounded-br-2xl border-r-4 border-b-4 border-white/90" />
          </div>
          {hasFlash ? (
            <Button
              type="button"
              variant="secondary"
              size="icon-lg"
              className="absolute right-3 bottom-3 size-12 rounded-full"
              onClick={() => void toggleFlash()}
              aria-pressed={flashOn}
              aria-label={t(
                flashOn ? "scan.camera.flashOff" : "scan.camera.flashOn"
              )}
            >
              {flashOn ? <FlashlightOff /> : <Flashlight />}
            </Button>
          ) : null}
        </>
      ) : null}
      {state === "starting" ? (
        <div className="absolute inset-0 flex items-center justify-center text-white">
          <Spinner className="size-8" />
          <span className="sr-only">{t("scan.camera.starting")}</span>
        </div>
      ) : null}
      {problem ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
          <CameraOff className="size-10" aria-hidden />
          <p className="font-medium text-balance">
            {t(`scan.camera.${state}`)}
          </p>
          <p className="text-sm text-pretty text-white/75">
            {t("scan.camera.fallback")}
          </p>
          {state !== "missing" ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {t("scan.camera.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
