import { cn } from "@/lib/utils"

/**
 * The association's logo, or a monogram in its own brand colour when there
 * isn't one. Most associations upload a logo eventually; none of them have one
 * on the first day, and an empty square looks broken.
 */
export function BrandMark({
  name,
  logoUrl,
  className,
}: {
  name: string
  logoUrl?: string | null
  className?: string
}) {
  const monogram = name
    .split(/[\s.]+/)
    .filter((part) => /[a-z]/i.test(part))
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")

  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt=""
        className={cn("size-8 shrink-0 rounded-lg object-contain", className)}
      />
    )
  }

  return (
    <div
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold",
        "bg-[var(--brand-solid)] text-primary-foreground",
        className
      )}
    >
      {monogram || name.slice(0, 2).toUpperCase()}
    </div>
  )
}
