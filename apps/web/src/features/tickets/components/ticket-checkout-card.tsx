import * as React from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { Minus, Plus, Ticket } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TicketOfferType } from "@memberadmin/contracts"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import { i18n, intlLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { useTicketCheckout, useTicketOffer } from "../api"

/** Matches TICKET_BUYER_RETENTION_DAYS in core. */
const RETENTION_DAYS = 30

function priceLabel(t: (k: string) => string, type: TicketOfferType) {
  return type.priceCents === 0
    ? t("checkout.free")
    : formatMoney(type.priceCents, type.currency)
}

/**
 * Public ticket checkout on the activity page: anonymous, phone first. One
 * ticket type and a quantity per order, name and email, then a full-page
 * redirect to Mollie. Renders nothing for an activity without ticket types.
 */
export function TicketCheckoutCard({ activityId }: { activityId: string }) {
  const { t } = useTranslation("tickets")
  const offer = useTicketOffer(activityId)
  const data = offer.data
  if (!data || data.types.length === 0) return null
  return (
    <CheckoutForm key={activityId} activityId={activityId} offer={data} t={t} />
  )
}

function CheckoutForm({
  activityId,
  offer,
  t,
}: {
  activityId: string
  offer: NonNullable<ReturnType<typeof useTicketOffer>["data"]>
  t: (key: string, options?: Record<string, unknown>) => string
}) {
  const navigate = useNavigate()
  const checkout = useTicketCheckout(activityId)
  const firstOnSale = offer.types.find((type) => type.state === "ON_SALE")
  const [typeId, setTypeId] = React.useState(firstOnSale?.id ?? "")
  const [quantity, setQuantity] = React.useState(1)
  const [name, setName] = React.useState(offer.buyer?.name ?? "")
  const [email, setEmail] = React.useState(offer.buyer?.email ?? "")
  const [website, setWebsite] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const selected = offer.types.find(
    (type) => type.id === typeId && type.state === "ON_SALE"
  )
  const max = selected?.maxQuantity ?? 0
  const qty = Math.min(Math.max(quantity, 1), Math.max(max, 1))
  const total = selected ? selected.priceCents * qty : 0
  const membersOnlyLocked = offer.types.some(
    (type) => type.state === "MEMBERS_ONLY"
  )

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected) return
    setError(null)
    checkout.mutate(
      {
        ticketTypeId: selected.id,
        quantity: qty,
        buyerName: name.trim(),
        buyerEmail: email.trim(),
        locale: i18n.language === "nl" ? "nl" : "en",
        website,
      },
      {
        onSuccess: (result) => {
          if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
          else
            void navigate({
              to: "/tickets/$orderToken",
              params: { orderToken: result.orderToken },
            } as never)
        },
        onError: (cause) => {
          if (isApiError(cause)) {
            const key = `errors.${cause.code}`
            setError(
              i18n.exists(`tickets:${key}`) ? t(key) : errorMessage(cause)
            )
          } else setError(t("errors.protection"))
        },
      }
    )
  }

  return (
    <Card id="tickets" data-testid="ticket-checkout">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ticket className="size-5 text-muted-foreground" aria-hidden />
          {t("checkout.title")}
        </CardTitle>
        <CardDescription>
          {offer.open ? t("checkout.lead") : t("checkout.closed")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={submit}
          noValidate={false}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              {t("checkout.type")}
            </legend>
            <div role="radiogroup" className="flex flex-col gap-2">
              {offer.types.map((type) => {
                const onSale = type.state === "ON_SALE"
                const active = type.id === typeId && onSale
                return (
                  <button
                    key={type.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!onSale}
                    onClick={() => {
                      setTypeId(type.id)
                      setQuantity(1)
                    }}
                    className={cn(
                      "flex min-h-14 w-full items-start justify-between gap-3 rounded-lg border p-3 text-left transition-colors",
                      "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      active
                        ? "border-primary bg-primary/5"
                        : "hover:bg-muted/50",
                      !onSale && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">{type.name}</span>
                      {type.description ? (
                        <span className="text-xs text-muted-foreground">
                          {type.description}
                        </span>
                      ) : null}
                      {!onSale ? (
                        <span className="text-xs text-muted-foreground">
                          {t(`checkout.state.${type.state}`, {
                            when: type.salesStartAt
                              ? new Intl.DateTimeFormat(intlLocale(), {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                  timeZone: offer.activity.timezone,
                                }).format(new Date(type.salesStartAt))
                              : "",
                          })}
                        </span>
                      ) : type.left !== null && type.left <= 20 ? (
                        <span className="text-xs text-muted-foreground">
                          {t("checkout.left", { count: type.left })}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {priceLabel(t, type)}
                    </span>
                  </button>
                )
              })}
            </div>
            {membersOnlyLocked ? (
              <Link
                to="/login"
                search={{ redirectTo: `/activities/${activityId}` } as never}
                className={buttonVariants({
                  variant: "link",
                  size: "sm",
                  className: "w-fit px-0",
                })}
              >
                {t("checkout.signInForMemberPrice")}
              </Link>
            ) : null}
          </fieldset>

          {selected ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <Label id="ticket-qty-label">{t("checkout.quantity")}</Label>
                <div
                  className="flex items-center gap-1"
                  role="group"
                  aria-labelledby="ticket-qty-label"
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-lg"
                    className="size-11"
                    aria-label={t("checkout.less")}
                    disabled={qty <= 1}
                    onClick={() => setQuantity(qty - 1)}
                  >
                    <Minus />
                  </Button>
                  <output
                    className="w-10 text-center text-lg font-semibold tabular-nums"
                    aria-live="polite"
                    data-testid="ticket-quantity"
                  >
                    {qty}
                  </output>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-lg"
                    className="size-11"
                    aria-label={t("checkout.more")}
                    disabled={qty >= max}
                    onClick={() => setQuantity(qty + 1)}
                  >
                    <Plus />
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ticket-name">{t("checkout.name")}</Label>
                <Input
                  id="ticket-name"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={120}
                  className="h-11"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ticket-email">{t("checkout.email")}</Label>
                <Input
                  id="ticket-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  required
                  maxLength={320}
                  className="h-11"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-describedby="ticket-email-hint"
                />
                <p
                  id="ticket-email-hint"
                  className="text-xs text-muted-foreground"
                >
                  {t("checkout.emailHint")}
                </p>
              </div>
              {/* Honeypot: invisible to people, irresistible to form-filling bots. */}
              <div
                aria-hidden
                className="absolute -left-[9999px] h-px w-px overflow-hidden"
              >
                <label>
                  Website
                  <input
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(event) => setWebsite(event.target.value)}
                    name="website"
                  />
                </label>
              </div>

              <div className="flex items-baseline justify-between border-t pt-3">
                <span className="text-sm text-muted-foreground">
                  {t("checkout.total")}
                </span>
                <span
                  className="text-lg font-semibold tabular-nums"
                  data-testid="ticket-total"
                >
                  {selected.priceCents === 0
                    ? t("checkout.free")
                    : formatMoney(total, selected.currency)}
                </span>
              </div>

              {error ? (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}

              <Button
                type="submit"
                size="lg"
                className="h-12 w-full text-base"
                disabled={checkout.isPending}
              >
                {checkout.isPending
                  ? t("checkout.paying")
                  : total > 0
                    ? t("checkout.pay", {
                        amount: formatMoney(total, selected.currency),
                      })
                    : t("checkout.getFree")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {total > 0
                  ? `${t("checkout.hold", { minutes: offer.holdMinutes })} `
                  : ""}
                {t("checkout.privacy", { days: RETENTION_DAYS })}
              </p>
            </>
          ) : null}
        </form>
      </CardContent>
    </Card>
  )
}
