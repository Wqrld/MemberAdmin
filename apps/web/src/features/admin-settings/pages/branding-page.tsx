import * as React from "react"
import { ImagePlus, TriangleAlert, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  hexColorSchema,
  type TenantBootstrap,
  type UpdateBrandingInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { BrandMark } from "@/components/brand-mark"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { isApiError } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { brandingStyle, contrastAgainstSurface } from "@/lib/theme"
import { cn } from "@/lib/utils"
import { uploadFile } from "@/lib/upload-file"
import { useUpdateBranding } from "../api"

type ColorKey = "primaryColor" | "secondaryColor" | "accentColor"
type ImageKey = "logo" | "banner" | "favicon"

interface ImageState {
  /** undefined = unchanged, null = remove, string = newly uploaded file. */
  fileId: string | null | undefined
  url: string | null
}

const MAX_BYTES = 5 * 1024 * 1024

/** `#abc` → `#aabbcc`, lowercase; anything else is returned untouched. */
function normaliseHex(value: string): string {
  const v = value.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(v))
    return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`
  return v
}

const colorHint: Record<ColorKey, { threshold: number; key: string }> = {
  primaryColor: { threshold: 3, key: "primary" },
  secondaryColor: { threshold: 4.5, key: "secondary" },
  accentColor: { threshold: 3, key: "accent" },
}

function ColorField({
  id,
  color,
  value,
  onChange,
}: {
  id: ColorKey
  color: ColorKey
  value: string
  onChange: (next: string) => void
}) {
  const { t } = useTranslation("admin-settings")
  const valid = hexColorSchema.safeParse(value).success
  const ratio = valid ? contrastAgainstSurface(normaliseHex(value)) : undefined
  const hint = colorHint[color]
  const weak = ratio !== undefined && ratio < hint.threshold

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`b-${id}`}>{t(`branding.colors.${hint.key}`)}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={t(`branding.colors.${hint.key}`)}
          value={valid ? normaliseHex(value) : "#000000"}
          onChange={(event) => onChange(event.target.value)}
          className="size-11 shrink-0 cursor-pointer rounded-lg border bg-transparent p-1"
        />
        <Input
          id={`b-${id}`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => valid && onChange(normaliseHex(value))}
          spellCheck={false}
          autoCapitalize="none"
          maxLength={7}
          aria-invalid={!valid}
          className="max-w-32 font-mono"
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {t(`branding.colors.${hint.key}Hint`)}
      </p>
      {!valid ? (
        <p role="alert" className="text-sm text-destructive">
          {t("branding.colors.invalid")}
        </p>
      ) : weak ? (
        <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t(`branding.colors.${hint.key}Warn`, { ratio: ratio.toFixed(1) })}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("branding.colors.ratio", { ratio: ratio?.toFixed(1) })}
        </p>
      )}
    </div>
  )
}

function ImageField({
  kind,
  state,
  onPick,
  onRemove,
  busy,
}: {
  kind: ImageKey
  state: ImageState
  onPick: (file: File) => void
  onRemove: () => void
  busy: boolean
}) {
  const { t } = useTranslation("admin-settings")
  const input = React.useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-col gap-2">
      <Label>{t(`branding.images.${kind}`)}</Label>
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "flex shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted",
            kind === "banner" ? "h-16 w-32" : "size-16"
          )}
        >
          {state.url ? (
            <img src={state.url} alt="" className="size-full object-contain" />
          ) : (
            <ImagePlus className="size-5 text-muted-foreground" aria-hidden />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? <Spinner data-icon="inline-start" /> : null}
            {state.url
              ? t("branding.images.replace")
              : t("branding.images.upload")}
          </Button>
          {state.url ? (
            <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
              <X data-icon="inline-start" />
              {t("branding.images.remove")}
            </Button>
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          accept={
            kind === "favicon"
              ? "image/png,image/svg+xml,image/x-icon,image/vnd.microsoft.icon"
              : "image/png,image/jpeg,image/webp,image/svg+xml"
          }
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) onPick(file)
          }}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {t(`branding.images.${kind}Hint`)}
      </p>
    </div>
  )
}

/** A miniature of the public landing page, themed only inside this box. */
function MockLanding({
  name,
  colors,
  logoUrl,
  bannerUrl,
  welcomeText,
}: {
  name: string
  colors: Record<ColorKey, string>
  logoUrl: string | null
  bannerUrl: string | null
  welcomeText: string
}) {
  const { t } = useTranslation("admin-settings")
  const valid = (Object.values(colors) as string[]).every(
    (c) => hexColorSchema.safeParse(c).success
  )
  const style = React.useMemo(
    () =>
      valid
        ? brandingStyle({
            primaryColor: normaliseHex(colors.primaryColor),
            secondaryColor: normaliseHex(colors.secondaryColor),
            accentColor: normaliseHex(colors.accentColor),
          })
        : undefined,
    [valid, colors]
  )
  return (
    <div
      aria-hidden
      style={style as React.CSSProperties}
      className="pointer-events-none overflow-hidden rounded-xl border bg-background text-foreground select-none"
    >
      <div className="flex h-11 items-center gap-2 border-b px-3">
        <BrandMark
          name={name}
          logoUrl={logoUrl}
          className="size-6 text-[10px]"
        />
        <span className="truncate text-sm font-medium">{name}</span>
        <span className="ml-auto rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">
          {t("branding.preview.signIn")}
        </span>
      </div>
      {bannerUrl ? (
        <img src={bannerUrl} alt="" className="h-24 w-full object-cover" />
      ) : null}
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <BrandMark
            name={name}
            logoUrl={logoUrl}
            className="size-10 text-sm"
          />
          <p className="font-heading text-xl font-semibold tracking-tight">
            {name}
          </p>
        </div>
        {welcomeText ? (
          <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">
            {welcomeText}
          </p>
        ) : null}
        <div className="flex gap-2">
          <span className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
            {t("branding.preview.join")}
          </span>
          <span className="rounded-md border px-3 py-1.5 text-sm font-medium">
            {t("branding.preview.signIn")}
          </span>
        </div>
        <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
          <span className="text-sm font-medium">
            {t("branding.preview.tier")}
          </span>
          <span className="text-lg font-semibold text-[var(--brand-ink)] tabular-nums">
            € 25,00
          </span>
          <span
            className="mt-1 w-fit rounded-full px-2 py-0.5 text-xs font-medium"
            style={{
              backgroundColor: "var(--brand-accent)",
              color: "var(--primary-foreground)",
            }}
          >
            {t("branding.preview.badge")}
          </span>
        </div>
      </div>
    </div>
  )
}

export function BrandingPage() {
  const tenant = useTenant()
  // Remounted after a save, when the saved branding (and so the baseline) changes.
  return <BrandingEditor key={JSON.stringify(tenant.branding)} />
}

function BrandingEditor() {
  const { t } = useTranslation("admin-settings")
  const tenant = useTenant()
  const update = useUpdateBranding()
  const b = tenant.branding

  const initial = React.useMemo(
    () => ({
      colors: {
        primaryColor: b.primaryColor,
        secondaryColor: b.secondaryColor,
        accentColor: b.accentColor,
      } as Record<ColorKey, string>,
      welcomeText: b.welcomeText ?? "",
      images: {
        logo: { fileId: undefined, url: b.logoUrl },
        banner: { fileId: undefined, url: b.bannerUrl },
        favicon: { fileId: undefined, url: b.faviconUrl },
      } as Record<ImageKey, ImageState>,
    }),
    [b]
  )

  const [colors, setColors] = React.useState(initial.colors)
  const [welcomeText, setWelcomeText] = React.useState(initial.welcomeText)
  const [images, setImages] = React.useState(initial.images)
  const [uploading, setUploading] = React.useState<ImageKey>()

  const colorsValid = (Object.values(colors) as string[]).every(
    (c) => hexColorSchema.safeParse(c).success
  )
  const dirty =
    (Object.keys(colors) as ColorKey[]).some(
      (key) => normaliseHex(colors[key]) !== normaliseHex(initial.colors[key])
    ) ||
    welcomeText !== initial.welcomeText ||
    (Object.values(images) as ImageState[]).some((i) => i.fileId !== undefined)

  const pick = async (kind: ImageKey, file: File) => {
    if (!file.type.startsWith("image/")) {
      toast.error(t("branding.images.notImage"))
      return
    }
    if (file.size > MAX_BYTES) {
      toast.error(t("branding.images.tooBig"))
      return
    }
    setUploading(kind)
    try {
      // The files API has no favicon purpose; a favicon is a small LOGO.
      const uploaded = await uploadFile(
        file,
        kind === "banner" ? "BANNER" : "LOGO"
      )
      setImages((current) => ({
        ...current,
        [kind]: { fileId: uploaded.id, url: uploaded.url },
      }))
    } catch (error) {
      // The files endpoint currently rejects `isPublic` on the query string
      // (it validates a boolean, the URL carries a string), so no public
      // upload can succeed until the API is fixed.
      if (isApiError(error) && error.details.some((d) => d.path === "isPublic"))
        toast.error(t("branding.images.serverUnsupported"))
      else toastError(error)
    } finally {
      setUploading(undefined)
    }
  }

  const save = () => {
    const input: UpdateBrandingInput = {
      primaryColor: normaliseHex(colors.primaryColor),
      secondaryColor: normaliseHex(colors.secondaryColor),
      accentColor: normaliseHex(colors.accentColor),
      welcomeText: welcomeText.trim() === "" ? null : welcomeText,
    }
    if (images.logo.fileId !== undefined) input.logoFileId = images.logo.fileId
    if (images.banner.fileId !== undefined)
      input.bannerFileId = images.banner.fileId
    if (images.favicon.fileId !== undefined)
      input.faviconFileId = images.favicon.fileId
    const result: TenantBootstrap["branding"] = {
      primaryColor: input.primaryColor!,
      secondaryColor: input.secondaryColor!,
      accentColor: input.accentColor!,
      logoUrl: images.logo.url,
      bannerUrl: images.banner.url,
      faviconUrl: images.favicon.url,
      welcomeText: input.welcomeText ?? null,
    }
    update.mutate(
      { input, result },
      {
        onSuccess: () => toast.success(t("branding.saved")),
        onError: toastError,
      }
    )
  }

  return (
    <div className="flex w-full max-w-6xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("branding.title")}
        description={t("branding.description")}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("branding.colorsTitle")}</CardTitle>
              <CardDescription>{t("branding.colorsBody")}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-2">
              {(["primaryColor", "secondaryColor", "accentColor"] as const).map(
                (key) => (
                  <ColorField
                    key={key}
                    id={key}
                    color={key}
                    value={colors[key]}
                    onChange={(next) =>
                      setColors((current) => ({ ...current, [key]: next }))
                    }
                  />
                )
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("branding.imagesTitle")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {(["logo", "banner", "favicon"] as const).map((kind) => (
                <ImageField
                  key={kind}
                  kind={kind}
                  state={images[kind]}
                  busy={uploading === kind}
                  onPick={(file) => void pick(kind, file)}
                  onRemove={() =>
                    setImages((current) => ({
                      ...current,
                      [kind]: { fileId: null, url: null },
                    }))
                  }
                />
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("branding.welcomeTitle")}</CardTitle>
              <CardDescription>{t("branding.welcomeBody")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Label htmlFor="b-welcome" className="sr-only">
                {t("branding.welcomeTitle")}
              </Label>
              <Textarea
                id="b-welcome"
                rows={4}
                maxLength={5000}
                value={welcomeText}
                onChange={(event) => setWelcomeText(event.target.value)}
              />
            </CardContent>
          </Card>
        </div>

        <aside className="flex flex-col gap-3 lg:sticky lg:top-4 lg:self-start">
          <h2 className="font-heading text-lg font-semibold">
            {t("branding.previewTitle")}
          </h2>
          <MockLanding
            name={tenant.name}
            colors={colors}
            logoUrl={images.logo.url}
            bannerUrl={images.banner.url}
            welcomeText={welcomeText}
          />
          <p className="text-sm text-muted-foreground">
            {t("branding.previewNote")}
          </p>
        </aside>
      </div>

      <div className="sticky bottom-20 z-10 flex items-center justify-end gap-3 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur md:bottom-4">
        <span
          className="mr-auto text-sm text-muted-foreground"
          aria-live="polite"
        >
          {dirty ? t("unsaved") : t("upToDate")}
        </span>
        <Button
          type="button"
          variant="ghost"
          disabled={!dirty || update.isPending}
          onClick={() => {
            setColors(initial.colors)
            setWelcomeText(initial.welcomeText)
            setImages(initial.images)
          }}
        >
          {t("branding.reset")}
        </Button>
        <Button
          type="button"
          disabled={!dirty || !colorsValid || update.isPending || !!uploading}
          onClick={save}
        >
          {update.isPending ? <Spinner data-icon="inline-start" /> : null}
          {t("save")}
        </Button>
      </div>
    </div>
  )
}
