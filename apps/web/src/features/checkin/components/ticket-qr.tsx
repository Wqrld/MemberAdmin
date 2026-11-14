import * as React from "react"
import QRCode from "qrcode"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/**
 * The ticket QR, rendered on the device (never by a third-party image
 * service). Always dark on white with a quiet zone, whatever the theme:
 * scanners read that best, also off a phone screen at full brightness.
 */
export function TicketQr({
  value,
  label,
  className,
}: {
  value: string
  label: string
  className?: string
}) {
  const [src, setSrc] = React.useState<string | null>(null)
  React.useEffect(() => {
    let live = true
    QRCode.toDataURL(value, {
      margin: 2,
      width: 512,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    }).then(
      (url) => {
        if (live) setSrc(url)
      },
      () => {
        if (live) setSrc(null)
      }
    )
    return () => {
      live = false
    }
  }, [value])

  if (!src)
    return (
      <Skeleton
        className={cn("aspect-square w-full max-w-72 rounded-xl", className)}
        aria-busy
      />
    )
  return (
    <img
      src={src}
      alt={label}
      width={288}
      height={288}
      data-testid="ticket-qr"
      className={cn(
        "aspect-square w-full max-w-72 rounded-xl border bg-white [image-rendering:pixelated]",
        className
      )}
    />
  )
}
