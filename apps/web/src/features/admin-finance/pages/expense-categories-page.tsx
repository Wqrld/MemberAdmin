import * as React from "react"
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
  Tags,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ButtonLink } from "@/components/button-link"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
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
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { fieldErrors } from "@/lib/errors"
import {
  useCategories,
  useCreateCategory,
  useUpdateCategory,
  type Category,
} from "../expenses-api"
import { expenseErrorMessage, hasCode } from "../expenses-lib"

export function ExpenseCategoriesPage() {
  const { t } = useTranslation("admin-finance")
  const categories = useCategories(true)
  const update = useUpdateCategory()
  const [editing, setEditing] = React.useState<Category | "new" | null>(null)
  const [archiving, setArchiving] = React.useState<Category | null>(null)
  const [moving, setMoving] = React.useState(false)

  const all = categories.data ?? []
  const active = all.filter((category) => !category.archived)
  const archived = all.filter((category) => category.archived)

  /** Writes positions 0..n for the new order; only the rows that moved are sent. */
  const move = async (index: number, delta: -1 | 1) => {
    const order = [...active]
    const [item] = order.splice(index, 1)
    if (!item) return
    order.splice(index + delta, 0, item)
    setMoving(true)
    try {
      for (const [position, category] of order.entries()) {
        if (category.position !== position)
          await update.mutateAsync({ id: category.id, position })
      }
    } catch (error) {
      toast.error(expenseErrorMessage(error))
    } finally {
      setMoving(false)
    }
  }

  const restore = (category: Category) =>
    update.mutate(
      { id: category.id, archived: false },
      {
        onSuccess: () =>
          toast.success(
            t("expenseCategories.restored", { name: category.name })
          ),
        onError: (error) => toast.error(expenseErrorMessage(error)),
      }
    )

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("expenseCategories.title")}
        description={t("expenseCategories.description")}
        actions={
          <>
            <ButtonLink
              to={"/admin/finance/expenses" as never}
              variant="outline"
            >
              {t("expenses.title")}
            </ButtonLink>
            <Button onClick={() => setEditing("new")}>
              <Plus data-icon="inline-start" />
              {t("expenseCategories.add")}
            </Button>
          </>
        }
      />

      {categories.isError ? (
        <ErrorState
          error={categories.error}
          onRetry={() => void categories.refetch()}
        />
      ) : !categories.data ? (
        <Skeleton className="h-48 w-full rounded-xl" aria-busy />
      ) : active.length === 0 && archived.length === 0 ? (
        <EmptyState
          icon={Tags}
          title={t("expenseCategories.none")}
          description={t("expenseCategories.noneBody")}
          action={
            <Button onClick={() => setEditing("new")}>
              <Plus data-icon="inline-start" />
              {t("expenseCategories.add")}
            </Button>
          }
        />
      ) : (
        <>
          <section aria-labelledby="cat-active" className="flex flex-col gap-2">
            <h2 id="cat-active" className="sr-only">
              {t("expenseCategories.active")}
            </h2>
            {active.length === 0 ? (
              <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                {t("expenseCategories.noneActive")}
              </p>
            ) : (
              <ol className="flex flex-col divide-y rounded-xl border">
                {active.map((category, index) => (
                  <li
                    key={category.id}
                    className="flex items-center gap-2 p-2 pl-3"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">
                        {category.name}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {category.ledgerCode
                          ? t("expenseCategories.ledgerCodeValue", {
                              code: category.ledgerCode,
                            })
                          : t("expenseCategories.noLedgerCode")}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("expenseCategories.moveUp", {
                          name: category.name,
                        })}
                        disabled={index === 0 || moving}
                        onClick={() => void move(index, -1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("expenseCategories.moveDown", {
                          name: category.name,
                        })}
                        disabled={index === active.length - 1 || moving}
                        onClick={() => void move(index, 1)}
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("expenseCategories.edit", {
                          name: category.name,
                        })}
                        onClick={() => setEditing(category)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("expenseCategories.archive", {
                          name: category.name,
                        })}
                        onClick={() => setArchiving(category)}
                      >
                        <Archive />
                      </Button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="text-xs text-muted-foreground">
              {t("expenseCategories.orderHint")}
            </p>
          </section>

          {archived.length > 0 ? (
            <section
              aria-labelledby="cat-archived"
              className="flex flex-col gap-2"
            >
              <h2
                id="cat-archived"
                className="font-heading text-sm font-semibold"
              >
                {t("expenseCategories.archived")}
              </h2>
              <ul className="flex flex-col divide-y rounded-xl border">
                {archived.map((category) => (
                  <li
                    key={category.id}
                    className="flex items-center gap-2 p-2 pl-3"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="truncate text-muted-foreground">
                        {category.name}
                      </span>
                      <Badge variant="outline">
                        {t("expenseCategories.archivedBadge")}
                      </Badge>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={update.isPending}
                      onClick={() => restore(category)}
                    >
                      <ArchiveRestore data-icon="inline-start" />
                      {t("expenseCategories.restore")}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {editing ? (
        <CategoryDialog
          category={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("expenseCategories.archiveTitle", {
          name: archiving?.name ?? "",
        })}
        description={t("expenseCategories.archiveBody")}
        confirmLabel={t("expenseCategories.archiveConfirm")}
        pending={update.isPending}
        onConfirm={() =>
          archiving &&
          update.mutate(
            { id: archiving.id, archived: true },
            {
              onSuccess: () => {
                toast.success(
                  t("expenseCategories.archivedDone", { name: archiving.name })
                )
                setArchiving(null)
              },
              onError: (error) => {
                setArchiving(null)
                toast.error(expenseErrorMessage(error))
              },
            }
          )
        }
      />
    </div>
  )
}

function CategoryDialog({
  category,
  onClose,
}: {
  category: Category | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const create = useCreateCategory()
  const update = useUpdateCategory()
  const [name, setName] = React.useState(category?.name ?? "")
  const [ledgerCode, setLedgerCode] = React.useState(category?.ledgerCode ?? "")
  const [errors, setErrors] = React.useState<{
    name?: string | undefined
    ledgerCode?: string | undefined
  }>({})
  const pending = create.isPending || update.isPending

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setErrors({ name: t("expenseCategories.nameRequired") })
      return
    }
    const body = { name: trimmed, ledgerCode: ledgerCode.trim() || null }
    const handlers = {
      onSuccess: () => {
        toast.success(
          t(
            category ? "expenseCategories.saved" : "expenseCategories.created",
            {
              name: trimmed,
            }
          )
        )
        onClose()
      },
      onError: (error: unknown) => {
        if (hasCode(error, "expense_category.duplicate")) {
          setErrors({ name: expenseErrorMessage(error) })
          return
        }
        const fields = fieldErrors(error)
        if (fields.name || fields.ledgerCode) {
          setErrors({
            ...(fields.name ? { name: fields.name } : {}),
            ...(fields.ledgerCode ? { ledgerCode: fields.ledgerCode } : {}),
          })
          return
        }
        toast.error(expenseErrorMessage(error))
      },
    }
    if (category) update.mutate({ id: category.id, ...body }, handlers)
    else create.mutate(body, handlers)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {category
              ? t("expenseCategories.editTitle")
              : t("expenseCategories.addTitle")}
          </DialogTitle>
          <DialogDescription>
            {category
              ? t("expenseCategories.editBody")
              : t("expenseCategories.addBody")}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="cat-name">
                {t("expenseCategories.name")}
              </FieldLabel>
              <Input
                id="cat-name"
                value={name}
                maxLength={100}
                autoFocus
                aria-invalid={!!errors.name}
                onChange={(event) => {
                  setName(event.target.value)
                  setErrors((previous) => ({ ...previous, name: undefined }))
                }}
              />
              {errors.name ? <FieldError>{errors.name}</FieldError> : null}
            </Field>
            <Field data-invalid={!!errors.ledgerCode}>
              <FieldLabel htmlFor="cat-ledger">
                {t("expenseCategories.ledgerCode")}
              </FieldLabel>
              <Input
                id="cat-ledger"
                value={ledgerCode}
                maxLength={20}
                inputMode="text"
                autoComplete="off"
                aria-invalid={!!errors.ledgerCode}
                onChange={(event) => setLedgerCode(event.target.value)}
              />
              <FieldDescription>
                {t("expenseCategories.ledgerCodeHint")}
              </FieldDescription>
              {errors.ledgerCode ? (
                <FieldError>{errors.ledgerCode}</FieldError>
              ) : null}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {category ? t("common.save") : t("expenseCategories.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
