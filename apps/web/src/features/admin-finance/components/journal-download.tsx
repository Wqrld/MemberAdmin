import * as React from "react"
import { Download } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage, fieldErrors } from "@/lib/errors"
import { useDownloadJournal } from "../api"
import { dayInput } from "../lib"

const MAX_DAYS = 366

/** Default range: the previous calendar month. */
function lastMonth(): { from: string; to: string } {
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const to = new Date(now.getFullYear(), now.getMonth(), 0)
  return { from: dayInput(from), to: dayInput(to) }
}

/**
 * Bookkeeping journal (CSV) for a date range of at most one year: invoices,
 * credit notes, voids, payments and refunds, for the accountant.
 */
export function JournalDownload() {
  const { t } = useTranslation("admin-finance")
  const download = useDownloadJournal()
  const [range, setRange] = React.useState(lastMonth)
  const [error, setError] = React.useState<string | null>(null)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const from = Date.parse(`${range.from}T00:00:00Z`)
    const to = Date.parse(`${range.to}T00:00:00Z`)
    if (Number.isNaN(from) || Number.isNaN(to))
      return setError(t("journal.required"))
    if (to < from) return setError(t("journal.order"))
    if ((to - from) / 86_400_000 > MAX_DAYS)
      return setError(t("journal.tooLong"))
    setError(null)
    download.mutate(range, {
      onSuccess: (filename) => toast.success(t("journal.done", { filename })),
      onError: (failure) => {
        const fields = fieldErrors(failure)
        setError(fields.to ?? fields.from ?? null)
        if (!fields.to && !fields.from) toast.error(errorMessage(failure))
      },
    })
  }

  return (
    <Card data-testid="journal-download">
      <CardHeader>
        <CardTitle>{t("journal.title")}</CardTitle>
        <CardDescription>{t("journal.body")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <Field className="sm:max-w-44">
            <FieldLabel htmlFor="journal-from">{t("journal.from")}</FieldLabel>
            <Input
              id="journal-from"
              type="date"
              value={range.from}
              onChange={(event) =>
                setRange({ ...range, from: event.target.value })
              }
            />
          </Field>
          <Field className="sm:max-w-44" data-invalid={!!error}>
            <FieldLabel htmlFor="journal-to">{t("journal.to")}</FieldLabel>
            <Input
              id="journal-to"
              type="date"
              aria-invalid={!!error}
              value={range.to}
              onChange={(event) =>
                setRange({ ...range, to: event.target.value })
              }
            />
          </Field>
          <Button type="submit" variant="outline" disabled={download.isPending}>
            {download.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Download data-icon="inline-start" />
            )}
            {t("journal.download")}
          </Button>
        </form>
        {error ? <FieldError className="mt-2">{error}</FieldError> : null}
      </CardContent>
    </Card>
  )
}
