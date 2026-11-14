import { cn } from "@/lib/utils"

export interface SponsorTileData {
  name: string
  imageUrl: string | null
  targetUrl: string | null
}

const TILE_CLASS =
  "flex h-14 min-w-36 items-center justify-center rounded-lg border bg-card px-4 text-sm text-muted-foreground transition-colors"

/**
 * One sponsor as members see it: the logo, or the name until one is uploaded.
 * Shared by the public home page, the member dashboard and the admin preview so
 * the preview can never drift from the real thing. `preview` renders the same
 * tile without a live link.
 */
export function SponsorTile({
  sponsor,
  preview,
}: {
  sponsor: SponsorTileData
  preview?: boolean
}) {
  const content = sponsor.imageUrl ? (
    <img
      src={sponsor.imageUrl}
      alt={sponsor.name}
      className="max-h-9 object-contain"
    />
  ) : (
    sponsor.name
  )

  if (preview || !sponsor.targetUrl)
    return (
      <div className={cn(TILE_CLASS, !preview && "text-foreground")}>
        {content}
      </div>
    )

  return (
    <a
      href={sponsor.targetUrl}
      target="_blank"
      rel="noreferrer noopener sponsored"
      className={cn(
        TILE_CLASS,
        "hover:border-[var(--brand-solid)] hover:text-foreground"
      )}
    >
      {content}
    </a>
  )
}
