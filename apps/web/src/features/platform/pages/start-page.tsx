import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation } from "@tanstack/react-query"
import { Check, MailCheck, X } from "lucide-react"
import { useForm, useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"
import {
  createTenantSchema,
  slugSchema,
  type CreateTenantInput,
} from "@memberadmin/contracts"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { fieldErrors, toastError } from "@/lib/errors"
import { associationUrl, rootDomain } from "@/lib/platform"
import { checkSlug, provisionAssociation } from "../api"

type FormValues = {
  name: string
  slug: string
  contactEmail: string
  ownerFirstName: string
  ownerLastName: string
  ownerEmail: string
}

type SlugState =
  | { state: "idle" }
  | { state: "invalid" }
  | { state: "checking" }
  | { state: "available" }
  | { state: "taken" }
  | { state: "error" }

function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}

/** Debounced availability: only valid slugs reach the server, and stale answers are dropped. */
function useSlugAvailability(slug: string): SlugState {
  const [result, setResult] = React.useState<{
    slug: string
    state: SlugState
  }>({ slug: "", state: { state: "idle" } })
  React.useEffect(() => {
    if (!slug) return
    if (!slugSchema.safeParse(slug).success) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      checkSlug(slug, controller.signal).then(
        ({ available }) =>
          setResult({
            slug,
            state: { state: available ? "available" : "taken" },
          }),
        (error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError")
            return
          setResult({ slug, state: { state: "error" } })
        }
      )
    }, 400)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [slug])

  if (!slug) return { state: "idle" }
  if (!slugSchema.safeParse(slug).success) return { state: "invalid" }
  return result.slug === slug ? result.state : { state: "checking" }
}

export function StartPage() {
  const { t, i18n } = useTranslation("platform")
  const [created, setCreated] = React.useState<{
    slug: string
    email: string
  }>()
  const [slugTouched, setSlugTouched] = React.useState(false)

  const form = useForm<FormValues>({
    resolver: zodResolver(
      createTenantSchema.omit({ timezone: true, locale: true })
    ) as never,
    defaultValues: {
      name: "",
      slug: "",
      contactEmail: "",
      ownerFirstName: "",
      ownerLastName: "",
      ownerEmail: "",
    },
  })
  const { register, control, formState, setValue } = form
  const { errors } = formState
  const slug = useWatch({ control, name: "slug" })
  const availability = useSlugAvailability(slug)

  const create = useMutation({
    mutationFn: (input: CreateTenantInput) => provisionAssociation(input),
  })

  const onSubmit = form.handleSubmit((values) => {
    if (availability.state === "taken") {
      form.setError("slug", { message: t("slug.taken") })
      return
    }
    const nl = i18n.language === "nl"
    create.mutate(
      {
        ...values,
        timezone: "Europe/Amsterdam",
        locale: nl ? "nl-NL" : "en-GB",
      },
      {
        onSuccess: () =>
          setCreated({ slug: values.slug, email: values.ownerEmail }),
        onError: (error) => {
          const server = fieldErrors(error)
          const known = Object.keys(server).filter((path) => path in values)
          for (const path of known)
            form.setError(path as keyof FormValues, { message: server[path] })
          if (known.length === 0) {
            if ((error as { code?: string }).code === "tenant.slug_taken")
              form.setError("slug", { message: t("slug.taken") })
            else toastError(error)
          }
        },
      }
    )
  })

  if (created) {
    const url = associationUrl(created.slug, "/login")
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 py-12">
        <MailCheck className="size-10 text-[var(--brand-ink)]" aria-hidden />
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-balance">
          {t("done.title")}
        </h1>
        <p className="text-pretty text-muted-foreground">
          {t("done.body", { email: created.email })}
        </p>
        <p className="rounded-lg bg-muted p-3 font-mono text-sm break-all">
          {created.slug}.{rootDomain()}
        </p>
        <div>
          <a href={url} className={buttonVariants({ size: "lg" })}>
            {t("done.cta")}
          </a>
        </div>
      </div>
    )
  }

  const slugError = errors.slug?.message
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-8 p-4 py-10 md:py-14">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-balance">
          {t("start.title")}
        </h1>
        <p className="text-pretty text-muted-foreground">{t("start.body")}</p>
      </header>

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-8">
        <section className="flex flex-col gap-4">
          <h2 className="font-heading text-lg font-semibold">
            {t("start.association")}
          </h2>
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="s-name">{t("fields.name")}</FieldLabel>
              <Input
                id="s-name"
                autoComplete="organization"
                aria-invalid={!!errors.name}
                {...register("name", {
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                    if (!slugTouched)
                      setValue("slug", slugify(event.target.value), {
                        shouldValidate: false,
                      })
                  },
                })}
              />
              <FieldError errors={[errors.name]} />
            </Field>

            <Field data-invalid={!!slugError || availability.state === "taken"}>
              <FieldLabel htmlFor="s-slug">{t("fields.slug")}</FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="s-slug"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="font-mono"
                  aria-invalid={!!slugError || availability.state === "taken"}
                  aria-describedby="s-slug-status"
                  {...register("slug", {
                    onChange: () => setSlugTouched(true),
                    setValueAs: (value: string) => value.toLowerCase().trim(),
                  })}
                />
                <span className="shrink-0 font-mono text-sm text-muted-foreground">
                  .{rootDomain()}
                </span>
              </div>
              <FieldDescription id="s-slug-status" aria-live="polite">
                {availability.state === "checking" ? (
                  <span className="inline-flex items-center gap-1">
                    <Spinner className="size-3" /> {t("slug.checking")}
                  </span>
                ) : availability.state === "available" ? (
                  <span className="inline-flex items-center gap-1 text-foreground">
                    <Check className="size-3.5 text-[var(--brand-ink)]" />
                    {t("slug.available", { host: `${slug}.${rootDomain()}` })}
                  </span>
                ) : availability.state === "taken" ? (
                  <span className="inline-flex items-center gap-1 text-destructive">
                    <X className="size-3.5" /> {t("slug.taken")}
                  </span>
                ) : availability.state === "invalid" ? (
                  <span className="text-destructive">{t("slug.invalid")}</span>
                ) : availability.state === "error" ? (
                  t("slug.error")
                ) : (
                  t("slug.hint")
                )}
              </FieldDescription>
              {slugError ? <FieldError>{slugError}</FieldError> : null}
            </Field>

            <Field data-invalid={!!errors.contactEmail}>
              <FieldLabel htmlFor="s-contact">
                {t("fields.contactEmail")}
              </FieldLabel>
              <Input
                id="s-contact"
                type="email"
                inputMode="email"
                autoComplete="off"
                aria-invalid={!!errors.contactEmail}
                {...register("contactEmail")}
              />
              <FieldDescription>
                {t("fields.contactEmailHint")}
              </FieldDescription>
              <FieldError errors={[errors.contactEmail]} />
            </Field>
          </FieldGroup>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="font-heading text-lg font-semibold">
            {t("start.owner")}
          </h2>
          <p className="-mt-2 text-sm text-muted-foreground">
            {t("start.ownerBody")}
          </p>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={!!errors.ownerFirstName}>
              <FieldLabel htmlFor="s-first">{t("fields.firstName")}</FieldLabel>
              <Input
                id="s-first"
                autoComplete="given-name"
                aria-invalid={!!errors.ownerFirstName}
                {...register("ownerFirstName")}
              />
              <FieldError errors={[errors.ownerFirstName]} />
            </Field>
            <Field data-invalid={!!errors.ownerLastName}>
              <FieldLabel htmlFor="s-last">{t("fields.lastName")}</FieldLabel>
              <Input
                id="s-last"
                autoComplete="family-name"
                aria-invalid={!!errors.ownerLastName}
                {...register("ownerLastName")}
              />
              <FieldError errors={[errors.ownerLastName]} />
            </Field>
            <Field data-invalid={!!errors.ownerEmail} className="sm:col-span-2">
              <FieldLabel htmlFor="s-owner">
                {t("fields.ownerEmail")}
              </FieldLabel>
              <Input
                id="s-owner"
                type="email"
                inputMode="email"
                autoComplete="email"
                aria-invalid={!!errors.ownerEmail}
                {...register("ownerEmail")}
              />
              <FieldError errors={[errors.ownerEmail]} />
            </Field>
          </FieldGroup>
        </section>

        <div>
          <Button type="submit" size="lg" disabled={create.isPending}>
            {create.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("start.submit")}
          </Button>
        </div>
      </form>
    </div>
  )
}
