import { Link, Navigate, useParams, useSearch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import type { PublicSignupForm } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { BrandMark } from "@/components/brand-mark"
import { ErrorState } from "@/components/error-state"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api-client"
import { formatMoney } from "@/lib/format"
import { usePublicSignupForm, usePublicSignupForms } from "../api"
import { SignupForm } from "./signup-form"

function useEmbed(): boolean {
  return (
    useSearch({
      strict: false,
      select: (s) => (s as { embed?: boolean }).embed,
    }) === true
  )
}

/** Heading block; the embed drops the logo row because the host site has its own. */
function Frame({
  title,
  intro,
  embed,
  children,
}: {
  title: string
  intro?: string | null | undefined
  embed: boolean
  children: React.ReactNode
}) {
  const tenant = useTenant()
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 p-4 py-6 md:py-10">
      <header className="flex flex-col gap-3">
        {embed ? null : (
          <div className="flex items-center gap-3">
            <BrandMark
              name={tenant.name}
              logoUrl={tenant.branding.logoUrl}
              className="size-10"
            />
            <span className="text-sm font-medium text-muted-foreground">
              {tenant.name}
            </span>
          </div>
        )}
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-balance">
          {title}
        </h1>
        {intro ? (
          <p className="max-w-prose text-pretty whitespace-pre-line text-muted-foreground">
            {intro}
          </p>
        ) : null}
      </header>
      {children}
    </div>
  )
}

/**
 * `/join`: one active form goes straight to it, several are offered as a list,
 * and with none the general application form (tier picker) is shown.
 */
export function JoinPage() {
  const { t } = useTranslation("join")
  const embed = useEmbed()
  const forms = usePublicSignupForms()

  if (forms.isPending) {
    return (
      <div
        className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 py-10"
        aria-busy
      >
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }

  const items = forms.data ?? []
  if (items.length === 1)
    return (
      <Navigate
        to="/join/$form"
        params={{ form: items[0]!.slug }}
        search={{ embed: embed || undefined }}
        replace
      />
    )

  if (items.length > 1)
    return (
      <Frame title={t("title")} intro={t("chooseIntro")} embed={embed}>
        <ul className="flex flex-col gap-3">
          {items.map((form) => (
            <li key={form.slug}>
              <Link
                to="/join/$form"
                params={{ form: form.slug }}
                search={{ embed: embed || undefined }}
                className="flex flex-col gap-1 rounded-xl border bg-card p-4 transition-colors outline-none hover:border-[var(--brand-solid)] focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="font-heading text-lg font-semibold">
                  {form.title}
                </span>
                {form.introText ? (
                  <span className="line-clamp-2 text-sm text-muted-foreground">
                    {form.introText}
                  </span>
                ) : null}
                {form.tier ? (
                  <span className="text-sm">
                    {form.tier.name} ·{" "}
                    {formatMoney(form.tier.priceCents, form.tier.currency)}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      </Frame>
    )

  return (
    <Frame title={t("title")} intro={t("intro")} embed={embed}>
      <SignupForm form={null} embed={embed} />
    </Frame>
  )
}

export function JoinFormPage() {
  const { t } = useTranslation("join")
  const { form: slug } = useParams({ strict: false }) as { form: string }
  const embed = useEmbed()
  const query = usePublicSignupForm(slug)

  if (query.isError) {
    const missing = isApiError(query.error) && query.error.status === 404
    return (
      <div className="mx-auto w-full max-w-2xl p-4 py-10">
        {missing ? (
          <ErrorState
            title={t("notFound.title")}
            description={t("notFound.body")}
            action={
              <Button
                variant="outline"
                nativeButton={false}
                render={
                  <Link to="/join" search={{ embed: embed || undefined }} />
                }
              >
                {t("notFound.action")}
              </Button>
            }
          />
        ) : (
          <ErrorState
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    )
  }

  if (query.isPending) {
    return (
      <div
        className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 py-10"
        aria-busy
      >
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }

  const form: PublicSignupForm = query.data
  return (
    <Frame title={form.title} intro={form.introText} embed={embed}>
      <SignupForm form={form} embed={embed} />
    </Frame>
  )
}
