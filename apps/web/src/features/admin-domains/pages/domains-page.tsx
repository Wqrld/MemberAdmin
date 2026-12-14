import * as React from "react"
import { Globe, Plus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { TenantDomainView } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import {
  useDomains,
  useMakePrimary,
  useRemoveDomain,
  useVerifyDomain,
} from "../api"
import { AddDomainDialog } from "../components/add-domain-dialog"
import { DomainCard } from "../components/domain-card"

type Pending = { kind: "primary" | "remove"; domain: TenantDomainView }

export function DomainsPage() {
  const { t } = useTranslation("admin-domains")
  const domains = useDomains()
  const verify = useVerifyDomain()
  const makePrimary = useMakePrimary()
  const remove = useRemoveDomain()
  const [adding, setAdding] = React.useState(false)
  const [confirm, setConfirm] = React.useState<Pending>()
  const [checkingId, setCheckingId] = React.useState<string>()

  const list = domains.data?.domains ?? []
  const customCount = list.filter((d) => d.kind === "CUSTOM").length
  const limitReached = !!domains.data && customCount >= domains.data.limit

  const check = (domain: TenantDomainView) => {
    setCheckingId(domain.id)
    verify.mutate(domain.id, {
      onSuccess: (result) =>
        result.status === "VERIFIED"
          ? toast.success(t("check.verified", { hostname: result.hostname }))
          : toast.info(t("check.notYet")),
      onError: (error) =>
        isApiError(error) && error.code === "domain.taken"
          ? toast.error(t("errors.domain.taken"))
          : toastError(error),
      onSettled: () => setCheckingId(undefined),
    })
  }

  const addButton = (
    <Button onClick={() => setAdding(true)} disabled={limitReached}>
      <Plus data-icon="inline-start" />
      {t("add.button")}
    </Button>
  )

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={addButton}
      />

      {domains.isError ? (
        <ErrorState
          error={domains.error}
          onRetry={() => void domains.refetch()}
        />
      ) : domains.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" aria-busy />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {list.map((domain) => (
              <DomainCard
                key={domain.id}
                domain={domain}
                checking={checkingId === domain.id}
                onCheck={() => check(domain)}
                onMakePrimary={() => setConfirm({ kind: "primary", domain })}
                onRemove={() => setConfirm({ kind: "remove", domain })}
              />
            ))}
          </ul>

          {customCount === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-5">
              <Globe className="size-5 text-muted-foreground" aria-hidden />
              <div className="flex flex-col gap-1">
                <h2 className="font-medium">{t("empty.title")}</h2>
                <p className="text-sm text-muted-foreground">
                  {t("empty.body")}
                </p>
              </div>
              {addButton}
            </div>
          ) : null}

          {limitReached ? (
            <p className="text-sm text-muted-foreground">
              {t("limit", { count: domains.data?.limit })}
            </p>
          ) : null}
        </>
      )}

      {adding ? (
        <AddDomainDialog
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            setAdding(false)
            toast.success(t("add.added"))
            // The new card carries the DNS steps; bring it into view.
            window.setTimeout(
              () =>
                document
                  .getElementById(`domain-${id}`)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" }),
              300
            )
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirm?.kind === "primary"}
        onOpenChange={(open) => !open && setConfirm(undefined)}
        destructive={false}
        title={t("primary.title", { hostname: confirm?.domain.hostname })}
        description={t("primary.body", { hostname: confirm?.domain.hostname })}
        confirmLabel={t("primary.confirm")}
        pending={makePrimary.isPending}
        onConfirm={() =>
          confirm &&
          makePrimary.mutate(confirm.domain.id, {
            onSuccess: () => {
              setConfirm(undefined)
              toast.success(
                t("primary.done", { hostname: confirm.domain.hostname })
              )
            },
            onError: toastError,
          })
        }
      />

      <ConfirmDialog
        open={confirm?.kind === "remove"}
        onOpenChange={(open) => !open && setConfirm(undefined)}
        title={t("remove.title", { hostname: confirm?.domain.hostname })}
        description={
          confirm?.domain.isPrimary
            ? t("remove.bodyPrimary", { hostname: confirm.domain.hostname })
            : t("remove.body", { hostname: confirm?.domain.hostname })
        }
        confirmLabel={t("remove.confirm")}
        pending={remove.isPending}
        onConfirm={() =>
          confirm &&
          remove.mutate(confirm.domain.id, {
            onSuccess: () => {
              setConfirm(undefined)
              toast.success(t("remove.done"))
            },
            onError: toastError,
          })
        }
      />
    </div>
  )
}
