import { ChevronRight } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { AgendaView } from "../components/agenda-view"

/** Visitor agenda at `/activities`, with the way in at the bottom. */
export function PublicActivitiesPage() {
  const { t } = useTranslation("activities")
  return (
    <>
      <AgendaView path="/activities" />
      <div className="mx-auto flex w-full max-w-4xl flex-col items-start gap-3 border-t p-4 md:flex-row md:items-center md:justify-between md:p-6">
        <p className="text-muted-foreground">{t("public.joinPrompt")}</p>
        <ButtonLink to="/join" variant="outline">
          {t("public.join")}
          <ChevronRight data-icon="inline-end" />
        </ButtonLink>
      </div>
    </>
  )
}
