import * as React from "react"
import { Info } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  MODULES,
  MODULE_GROUPS,
  dependentsOf,
  moduleDef,
  type ModuleKey,
} from "@memberadmin/contracts"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { useModulesView, useUpdateModules } from "../api"

export function ModulesPage() {
  const { t } = useTranslation("admin-settings")
  const view = useModulesView()
  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("modules.title")}
        description={t("modules.description")}
      />
      {view.isError ? (
        <ErrorState error={view.error} onRetry={() => void view.refetch()} />
      ) : view.isPending ? (
        <div className="flex flex-col gap-4" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <Editor saved={view.data.modules} />
      )}
    </div>
  )
}

/** Prerequisites of `key`, recursively: switching a module on brings these along. */
function requirementsOf(key: ModuleKey): ModuleKey[] {
  const out = new Set<ModuleKey>()
  const visit = (k: ModuleKey) => {
    for (const dep of moduleDef(k).requires) {
      if (!out.has(dep)) {
        out.add(dep)
        visit(dep)
      }
    }
  }
  visit(key)
  return [...out]
}

/**
 * The API lists only the modules production mode shows (docs/production-mode.md):
 * a hidden one is absent from `saved`, so it gets no row, and saving sends only
 * the shown ones (the API keeps the rest as stored).
 */
function Editor({ saved }: { saved: Partial<Record<ModuleKey, boolean>> }) {
  const { t } = useTranslation("admin-settings")
  const update = useUpdateModules()
  const [draft, setDraft] = React.useState(saved)

  const shown = MODULES.filter((def) => def.key in saved)
  const changed = shown.filter((def) => draft[def.key] !== saved[def.key])
  const dirty = changed.length > 0

  // Keep the set consistent while editing, so a save never fails on a dependency.
  const toggle = (key: ModuleKey, on: boolean) =>
    setDraft((previous) => {
      const next = { ...previous, [key]: on }
      const linked = on ? requirementsOf(key) : dependentsOf(key)
      for (const other of linked) if (other in saved) next[other] = on
      return next
    })

  const save = () =>
    update.mutate(
      { modules: draft },
      {
        onSuccess: (view) => {
          setDraft(view.modules)
          toast.success(t("modules.saved"))
        },
      }
    )

  const name = (key: ModuleKey) => t(`modules.items.${key}.name`)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{t("modules.dataKept")}</span>
      </p>

      {MODULE_GROUPS.filter((group) =>
        shown.some((def) => def.group === group)
      ).map((group) => (
        <section key={group} className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold tracking-tight">
            {t(`modules.groups.${group}`)}
          </h2>
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {shown
              .filter((def) => def.group === group)
              .map((def) => {
                const id = `module-${def.key}`
                const on = draft[def.key] === true
                const isChanged = on !== saved[def.key]
                const offDependents = dependentsOf(def.key).filter(
                  (dep) => saved[dep]
                )
                return (
                  <li
                    key={def.key}
                    className={cn(
                      "flex items-start gap-4 p-4",
                      isChanged && "bg-[var(--brand-solid)]/5"
                    )}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <label htmlFor={id} className="font-medium">
                        {name(def.key)}
                      </label>
                      <p className="text-sm text-muted-foreground">
                        {t(`modules.items.${def.key}.body`)}
                      </p>
                      {def.requires.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          {t("modules.requires", {
                            list: def.requires.map(name).join(", "),
                          })}
                        </p>
                      ) : null}
                      {isChanged && !on && offDependents.length > 0 ? (
                        <p
                          role="note"
                          className="mt-1 rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
                        >
                          {t("modules.alsoOff", {
                            list: offDependents.map(name).join(", "),
                          })}
                        </p>
                      ) : null}
                    </div>
                    <Switch
                      id={id}
                      checked={on}
                      onCheckedChange={(checked) => toggle(def.key, checked)}
                      className="mt-0.5"
                    />
                  </li>
                )
              })}
          </ul>
        </section>
      ))}

      <div
        className={cn(
          "sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6 lg:mx-0 lg:rounded-xl lg:border lg:px-4",
          !dirty && "hidden"
        )}
        role="region"
        aria-label={t("modules.unsaved")}
      >
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {t("modules.changes", { count: changed.length })}
        </span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => setDraft(saved)}
            disabled={update.isPending}
          >
            {t("modules.discard")}
          </Button>
          <Button
            className="min-h-11"
            onClick={save}
            disabled={update.isPending}
          >
            {update.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("modules.save")}
          </Button>
        </div>
      </div>
    </div>
  )
}
