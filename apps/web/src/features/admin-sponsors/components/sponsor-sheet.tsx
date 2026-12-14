import * as React from "react"
import { ImagePlus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  httpUrlSchema,
  type SponsorPlacement,
  type SponsorView,
} from "@memberadmin/contracts"
import { SponsorTile } from "@/components/sponsor-tile"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { fieldErrors, toastError } from "@/lib/errors"
import { localizeValidationMessage } from "@/lib/i18n"
import { uploadFile } from "@/lib/upload-file"
import { discardUpload, useSponsorMutations } from "../api"
import {
  ORDER_PRESETS,
  PLACEMENTS,
  endOfDay,
  normaliseUrl,
  orderFromWeight,
  startOfDay,
  toDateInput,
  type OrderPreset,
} from "../lib"

const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]

/**
 * Create or edit one sponsor. The form is keyed by the sponsor id, so each
 * opening starts from the saved values and a cancelled edit leaves no trace.
 */
export function SponsorSheet({
  open,
  sponsor,
  onOpenChange,
}: {
  open: boolean
  /** `null` creates a new sponsor. */
  sponsor: SponsorView | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {open ? (
          <SponsorForm
            key={sponsor?.id ?? "new"}
            sponsor={sponsor}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function SponsorForm({
  sponsor,
  onClose,
}: {
  sponsor: SponsorView | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-sponsors")
  const { create, update } = useSponsorMutations()
  const pending = create.isPending || update.isPending

  const [name, setName] = React.useState(sponsor?.name ?? "")
  const [targetUrl, setTargetUrl] = React.useState(sponsor?.targetUrl ?? "")
  const [placement, setPlacement] = React.useState<SponsorPlacement>(
    sponsor?.placement ?? "footer"
  )
  const [weight, setWeight] = React.useState(
    sponsor?.weight ?? ORDER_PRESETS.normal
  )
  const [startsAt, setStartsAt] = React.useState(
    toDateInput(sponsor?.startsAt ?? null)
  )
  const [endsAt, setEndsAt] = React.useState(
    toDateInput(sponsor?.endsAt ?? null)
  )
  const [image, setImage] = React.useState({
    fileId: sponsor?.imageFileId ?? null,
    url: sponsor?.imageUrl ?? null,
  })
  /** Uploaded in this session but not saved yet: deleted again if the user walks away. */
  const unsaved = React.useRef<string | null>(null)
  const [uploading, setUploading] = React.useState(false)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const fileInput = React.useRef<HTMLInputElement>(null)

  const order = orderFromWeight(weight)

  const dropUnsaved = () => {
    if (unsaved.current) discardUpload(unsaved.current)
    unsaved.current = null
  }
  // Escape, a tap outside and Cancel all unmount the form; clean up in one place.
  React.useEffect(() => dropUnsaved, [])

  const pick = async (file: File) => {
    if (!IMAGE_TYPES.includes(file.type)) {
      setErrors((e) => ({ ...e, image: t("form.image.notImage") }))
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setErrors((e) => ({ ...e, image: t("form.image.tooBig") }))
      return
    }
    setErrors((e) => ({ ...e, image: "" }))
    setUploading(true)
    try {
      const uploaded = await uploadFile(file, "SPONSOR")
      dropUnsaved()
      unsaved.current = uploaded.id
      setImage({ fileId: uploaded.id, url: uploaded.url })
    } catch (error) {
      toastError(error)
    } finally {
      setUploading(false)
    }
  }

  const removeImage = () => {
    dropUnsaved()
    setImage({ fileId: null, url: null })
  }

  const validate = (): Record<string, string> => {
    const next: Record<string, string> = {}
    if (!name.trim()) next.name = t("form.name.required")
    const url = normaliseUrl(targetUrl)
    if (url && !httpUrlSchema.safeParse(url).success)
      next.targetUrl = t("form.link.invalid")
    if (startsAt && endsAt && endsAt < startsAt)
      next.endsAt = t("form.window.order")
    return next
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length > 0) return

    const body = {
      name: name.trim(),
      imageFileId: image.fileId,
      targetUrl: normaliseUrl(targetUrl) || null,
      placement,
      weight,
      startsAt: startOfDay(startsAt),
      endsAt: endOfDay(endsAt),
    }
    const onSuccess = () => {
      unsaved.current = null // now owned by the sponsor
      toast.success(t(sponsor ? "saved" : "created"))
      onClose()
    }
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (Object.keys(server).length > 0)
        setErrors(
          Object.fromEntries(
            Object.entries(server).map(([path, message]) => [
              path,
              localizeValidationMessage(message),
            ])
          )
        )
      else toastError(error)
    }
    if (sponsor)
      update.mutate({ id: sponsor.id, ...body }, { onSuccess, onError })
    else create.mutate(body, { onSuccess, onError })
  }

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} noValidate>
      <SheetHeader>
        <SheetTitle>
          {t(sponsor ? "form.editTitle" : "form.newTitle")}
        </SheetTitle>
        <SheetDescription>{t("form.intro")}</SheetDescription>
      </SheetHeader>

      <div className="flex flex-1 flex-col gap-5 px-4 pb-4">
        <section
          aria-label={t("preview.label")}
          className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-4"
        >
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t("preview.label")}
          </p>
          <div>
            <SponsorTile
              preview
              sponsor={{
                name: name.trim() || t("preview.placeholderName"),
                imageUrl: image.url,
                targetUrl: null,
              }}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {t(`placements.${placement}.where`)}
          </p>
        </section>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sp-name">{t("form.name.label")}</Label>
          <Input
            id="sp-name"
            autoFocus
            maxLength={200}
            value={name}
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "sp-name-error" : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {errors.name ? (
            <p id="sp-name-error" className="text-sm text-destructive">
              {errors.name}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sp-image">{t("form.image.label")}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              id="sp-image"
              type="file"
              accept={IMAGE_TYPES.join(",")}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) void pick(file)
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={uploading}
              onClick={() => fileInput.current?.click()}
            >
              {uploading ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ImagePlus data-icon="inline-start" />
              )}
              {t(image.url ? "form.image.replace" : "form.image.choose")}
            </Button>
            {image.url ? (
              <Button type="button" variant="ghost" onClick={removeImage}>
                <Trash2 data-icon="inline-start" />
                {t("form.image.remove")}
              </Button>
            ) : null}
          </div>
          <p
            className={
              errors.image
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
          >
            {errors.image || t("form.image.hint")}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sp-link">{t("form.link.label")}</Label>
          <Input
            id="sp-link"
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="https://"
            maxLength={2048}
            value={targetUrl}
            aria-invalid={!!errors.targetUrl}
            aria-describedby="sp-link-help"
            onChange={(event) => setTargetUrl(event.target.value)}
          />
          <p
            id="sp-link-help"
            className={
              errors.targetUrl
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
          >
            {errors.targetUrl ?? t("form.link.hint")}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sp-placement">{t("form.placement.label")}</Label>
          <NativeSelect
            id="sp-placement"
            value={placement}
            onChange={(event) =>
              setPlacement(event.target.value as SponsorPlacement)
            }
          >
            {PLACEMENTS.map((value) => (
              <option key={value} value={value}>
                {t(`placements.${value}.name`)}
              </option>
            ))}
          </NativeSelect>
          <p className="text-sm text-muted-foreground">
            {t(`placements.${placement}.hint`)}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sp-order">{t("form.order.label")}</Label>
          <NativeSelect
            id="sp-order"
            value={order}
            onChange={(event) => {
              const value = event.target.value as OrderPreset | "custom"
              if (value !== "custom") setWeight(ORDER_PRESETS[value])
            }}
          >
            <option value="first">{t("form.order.first")}</option>
            <option value="normal">{t("form.order.normal")}</option>
            <option value="later">{t("form.order.later")}</option>
            {order === "custom" ? (
              <option value="custom">
                {t("form.order.custom", { weight })}
              </option>
            ) : null}
          </NativeSelect>
          <p className="text-sm text-muted-foreground">
            {t("form.order.hint")}
          </p>
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1.5 text-sm font-medium">
            {t("form.window.legend")}
          </legend>
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sp-from" className="text-muted-foreground">
                {t("form.window.from")}
              </Label>
              <Input
                id="sp-from"
                type="date"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sp-until" className="text-muted-foreground">
                {t("form.window.until")}
              </Label>
              <Input
                id="sp-until"
                type="date"
                value={endsAt}
                min={startsAt || undefined}
                aria-invalid={!!errors.endsAt}
                aria-describedby={errors.endsAt ? "sp-until-error" : undefined}
                onChange={(event) => setEndsAt(event.target.value)}
              />
            </div>
          </div>
          {errors.endsAt ? (
            <p id="sp-until-error" className="text-sm text-destructive">
              {errors.endsAt}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("form.window.hint")}
            </p>
          )}
        </fieldset>
      </div>

      <SheetFooter className="sticky bottom-0 flex-row justify-end gap-2 border-t bg-background">
        <Button type="button" variant="outline" onClick={onClose}>
          {t("form.cancel")}
        </Button>
        <Button type="submit" disabled={pending || uploading}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          {t(sponsor ? "form.save" : "form.create")}
        </Button>
      </SheetFooter>
    </form>
  )
}
