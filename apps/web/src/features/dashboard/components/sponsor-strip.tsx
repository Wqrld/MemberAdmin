import { useTranslation } from "react-i18next"
import { useSession } from "@/app/session"
import { SponsorTile } from "@/components/sponsor-tile"

/**
 * Sponsors are a paid-for, contractual obligation for most associations, so
 * they get a real, legible slot rather than being tucked into a footer nobody
 * scrolls to. Images come from the tenant's own storage; the name is the
 * fallback until one is uploaded.
 */
export function SponsorStrip() {
  const { t } = useTranslation("dashboard")
  const { tenant } = useSession()
  const sponsors = tenant.sponsors.filter(
    (sponsor) => sponsor.placement === "footer"
  )

  if (sponsors.length === 0) return null

  return (
    <section className="flex flex-col gap-3 border-t pt-6">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {t("sponsors")}
      </h2>
      <ul className="flex flex-wrap items-center gap-3">
        {sponsors.map((sponsor) => (
          <li key={sponsor.id}>
            <SponsorTile sponsor={sponsor} />
          </li>
        ))}
      </ul>
    </section>
  )
}
