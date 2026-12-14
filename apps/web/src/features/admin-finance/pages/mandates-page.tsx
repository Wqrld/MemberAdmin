import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Plus, Signature } from "lucide-react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS, createMandateSchema } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage, fieldErrors } from "@/lib/errors"
import {
  flatten,
  useCreateMandate,
  useMandates,
  useRevokeMandate,
  type Mandate,
} from "../api"
import { MemberLink, MemberSearch } from "../components/bits"
import { dayInput, fmtDay } from "../lib"
import type { MandatesSearch } from "../search"

const ROUTE = "/admin/finance/mandates" as const

export function MandatesPage() {
  const { t } = useTranslation("admin-finance")
  const search = useSearch({ strict: false }) as MandatesSearch
  const navigate = useNavigate()
  const setSearch = (patch: Partial<MandatesSearch>) =>
    void navigate({
      to: ROUTE,
      search: ((previous: MandatesSearch) => ({
        ...previous,
        ...patch,
      })) as never,
      replace: true,
    })

  const list = useMandates({ status: search.status, memberId: search.memberId })
  const rows = flatten(list.data)
  const revoke = useRevokeMandate()
  const [revoking, setRevoking] = React.useState<Mandate | null>(null)

  const columns = React.useMemo<ColumnDef<Mandate, unknown>[]>(
    () => [
      {
        id: "member",
        header: t("mandates.member"),
        meta: { mobile: "title" },
        cell: ({ row }) =>
          row.original.member ? (
            <MemberLink
              id={row.original.member.id}
              name={row.original.member.displayName}
            />
          ) : (
            "—"
          ),
      },
      {
        id: "reference",
        header: t("mandates.reference"),
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.reference}</span>
        ),
      },
      {
        id: "iban",
        header: t("mandates.iban"),
        cell: ({ row }) => (
          <span className="font-mono text-xs whitespace-nowrap">
            {row.original.ibanMasked}
          </span>
        ),
      },
      {
        id: "signed",
        header: t("mandates.signed"),
        cell: ({ row }) => (
          <span className="flex flex-col whitespace-nowrap">
            {fmtDay(row.original.signedAt)}
            <span className="text-xs text-muted-foreground">
              {t(`mandates.via.${row.original.signedVia}`)}
            </span>
          </span>
        ),
      },
      {
        id: "sequence",
        header: t("mandates.sequence"),
        cell: ({ row }) => (
          <Badge
            variant="outline"
            title={t(`mandates.sequenceHint.${row.original.sequence}`)}
          >
            {row.original.sequence}
          </Badge>
        ),
      },
      {
        id: "status",
        header: t("mandates.status"),
        cell: ({ row }) =>
          row.original.status === "ACTIVE" ? (
            <Badge>{t("mandates.statuses.ACTIVE")}</Badge>
          ) : (
            <Badge variant="outline">
              {t("mandates.revokedOn", {
                date: fmtDay(row.original.revokedAt),
              })}
            </Badge>
          ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        meta: { mobile: "hidden", className: "text-right" },
        cell: ({ row }) =>
          row.original.status === "ACTIVE" ? (
            <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRevoking(row.original)}
              >
                {t("mandates.revoke")}
              </Button>
            </Can>
          ) : null,
      },
    ],
    [t]
  )

  const filtered = !!(search.status || search.memberId)
  const memberName = search.memberId ? rows[0]?.member?.displayName : undefined

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("mandates.title")}
        description={t("mandates.description")}
        actions={
          <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
            <Button onClick={() => setSearch({ add: true })}>
              <Plus data-icon="inline-start" />
              {t("mandates.add")}
            </Button>
          </Can>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          aria-label={t("mandates.status")}
          value={search.status ?? ""}
          onChange={(event) =>
            setSearch({
              status: (event.target.value ||
                undefined) as MandatesSearch["status"],
            })
          }
        >
          <option value="">{t("mandates.anyStatus")}</option>
          <option value="ACTIVE">{t("mandates.statuses.ACTIVE")}</option>
          <option value="REVOKED">{t("mandates.statuses.REVOKED")}</option>
        </NativeSelect>
        {search.memberId ? (
          <Button
            variant="secondary"
            onClick={() => setSearch({ memberId: undefined })}
          >
            {memberName ?? t("mandates.oneMember")} ×
          </Button>
        ) : null}
        <Link
          to="/admin/finance/debtors"
          search={{ mandate: "without" } as never}
          className="text-sm underline"
        >
          {t("mandates.withoutLink")}
        </Link>
      </div>

      <ResponsiveList
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        hasNextPage={list.hasNextPage}
        isFetchingNextPage={list.isFetchingNextPage}
        onLoadMore={() => void list.fetchNextPage()}
        empty={
          <EmptyState
            icon={Signature}
            title={filtered ? t("mandates.noMatch") : t("mandates.none")}
            {...(filtered ? {} : { description: t("mandates.noneBody") })}
            filtered={filtered}
            onClearFilters={() =>
              setSearch({ status: undefined, memberId: undefined })
            }
          />
        }
      />

      {search.add ? (
        <AddMandateDialog onClose={() => setSearch({ add: undefined })} />
      ) : null}

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("mandates.revokeTitle")}
        description={t("mandates.revokeBody", {
          name: revoking?.member?.displayName ?? "",
          reference: revoking?.reference ?? "",
        })}
        confirmLabel={t("mandates.revoke")}
        pending={revoke.isPending}
        onConfirm={() =>
          revoking &&
          revoke.mutate(
            { id: revoking.id },
            {
              onSuccess: () => {
                toast.success(t("mandates.revoked"))
                setRevoking(null)
              },
            }
          )
        }
      />
    </div>
  )
}

interface AddValues {
  memberId: string
  iban: string
  accountHolder: string
  bic: string
  signedAt: string
  signedVia: "PAPER" | "IMPORT"
  alreadyCollected: boolean
}

function AddMandateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("admin-finance")
  const create = useCreateMandate()
  const [member, setMember] = React.useState<{
    id: string
    displayName: string
  } | null>(null)
  const form = useForm<AddValues>({
    resolver: zodResolver(createMandateSchema) as never,
    defaultValues: {
      memberId: "",
      iban: "",
      accountHolder: "",
      bic: "",
      signedAt: dayInput(),
      signedVia: "PAPER",
      alreadyCollected: false,
    },
  })
  const { register, control, formState, setValue } = form
  const { errors } = formState

  const onSubmit = form.handleSubmit((values) => {
    create.mutate(
      {
        ...values,
        signedAt: new Date(`${values.signedAt}T12:00:00`),
        bic: values.bic || null,
      } as never,
      {
        onSuccess: () => {
          toast.success(t("mandates.added"))
          onClose()
        },
        onError: (error) => {
          const server = fieldErrors(error)
          const known = Object.keys(server).filter((path) => path in values)
          for (const path of known)
            form.setError(path as keyof AddValues, { message: server[path] })
          if (known.length === 0) toast.error(errorMessage(error))
        },
      }
    )
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("mandates.addTitle")}</DialogTitle>
          <DialogDescription>{t("mandates.addBody")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          <FieldGroup>
            <Field data-invalid={!!errors.memberId}>
              <FieldLabel>{t("mandates.member")}</FieldLabel>
              <MemberSearch
                picked={member}
                autoFocus
                onPick={(picked) => {
                  setMember(picked)
                  setValue("memberId", picked.id, { shouldValidate: true })
                  if (!form.getValues("accountHolder"))
                    setValue("accountHolder", picked.displayName)
                }}
                onClear={() => {
                  setMember(null)
                  setValue("memberId", "")
                }}
              />
              {errors.memberId ? (
                <FieldError>{t("mandates.pickMember")}</FieldError>
              ) : null}
            </Field>
            <Field data-invalid={!!errors.iban}>
              <FieldLabel htmlFor="md-iban">
                {t("mandates.ibanLabel")}
              </FieldLabel>
              <Input
                id="md-iban"
                autoComplete="off"
                aria-invalid={!!errors.iban}
                {...register("iban")}
              />
              <FieldError errors={[errors.iban]} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.accountHolder}>
                <FieldLabel htmlFor="md-holder">
                  {t("mandates.holder")}
                </FieldLabel>
                <Input
                  id="md-holder"
                  aria-invalid={!!errors.accountHolder}
                  {...register("accountHolder")}
                />
                <FieldError errors={[errors.accountHolder]} />
              </Field>
              <Field data-invalid={!!errors.bic}>
                <FieldLabel htmlFor="md-bic">{t("mandates.bic")}</FieldLabel>
                <Input
                  id="md-bic"
                  aria-invalid={!!errors.bic}
                  {...register("bic")}
                />
                <FieldError errors={[errors.bic]} />
              </Field>
              <Field data-invalid={!!errors.signedAt}>
                <FieldLabel htmlFor="md-signed">
                  {t("mandates.signedOn")}
                </FieldLabel>
                <Input
                  id="md-signed"
                  type="date"
                  max={dayInput()}
                  aria-invalid={!!errors.signedAt}
                  {...register("signedAt")}
                />
                <FieldError errors={[errors.signedAt]} />
              </Field>
              <Field>
                <FieldLabel htmlFor="md-via">{t("mandates.source")}</FieldLabel>
                <NativeSelect id="md-via" {...register("signedVia")}>
                  <option value="PAPER">{t("mandates.via.PAPER")}</option>
                  <option value="IMPORT">{t("mandates.via.IMPORT")}</option>
                </NativeSelect>
              </Field>
            </div>
            <Field orientation="horizontal">
              <Controller
                control={control}
                name="alreadyCollected"
                render={({ field }) => (
                  <Checkbox
                    id="md-collected"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(!!checked)}
                  />
                )}
              />
              <div className="flex flex-col gap-0.5">
                <FieldLabel htmlFor="md-collected">
                  {t("mandates.alreadyCollected")}
                </FieldLabel>
                <FieldDescription>
                  {t("mandates.alreadyCollectedHint")}
                </FieldDescription>
              </div>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("mandates.addSave")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
