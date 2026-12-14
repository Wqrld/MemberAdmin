import * as React from "react"
import { useTranslation } from "react-i18next"
import { addCustomDomainSchema } from "@memberadmin/contracts"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { fieldErrors, toastError } from "@/lib/errors"
import { isApiError } from "@/lib/api-client"
import { useAddDomain } from "../api"

/** Server codes that belong under the input rather than in a toast. */
const FIELD_CODES = new Set([
  "domain.already_added",
  "domain.taken",
  "domain.limit_reached",
])

export function AddDomainDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void
  onAdded: (id: string) => void
}) {
  const { t } = useTranslation("admin-domains")
  const add = useAddDomain()
  const [value, setValue] = React.useState("")
  const [error, setError] = React.useState<string>()

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const parsed = addCustomDomainSchema.safeParse({ hostname: value })
    if (!parsed.success) {
      setError(t("add.invalid"))
      return
    }
    setError(undefined)
    add.mutate(parsed.data, {
      onSuccess: (domain) => onAdded(domain.id),
      onError: (failure) => {
        if (isApiError(failure) && FIELD_CODES.has(failure.code)) {
          setError(t(`errors.${failure.code}`))
          return
        }
        const server = fieldErrors(failure).hostname
        if (server)
          setError(t(`errors.${server}`, { defaultValue: t("add.invalid") }))
        else toastError(failure)
      },
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("add.title")}</DialogTitle>
          <DialogDescription>{t("add.description")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="domain-hostname">{t("add.label")}</FieldLabel>
            <Input
              id="domain-hostname"
              value={value}
              onChange={(event) => {
                setValue(event.target.value)
                setError(undefined)
              }}
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              placeholder="leden.vereniging.nl"
              aria-invalid={!!error}
            />
            <FieldDescription>{t("add.hint")}</FieldDescription>
            <FieldError>{error}</FieldError>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={add.isPending || value.trim() === ""}
            >
              {add.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("add.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
