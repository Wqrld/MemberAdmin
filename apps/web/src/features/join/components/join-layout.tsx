import { Outlet, useSearch } from "@tanstack/react-router"
import { PublicLayout } from "@/app/layouts/public-layout"

/** Embedded: no chrome at all, the host page frames it. Otherwise the public frame. */
export function JoinLayout() {
  const embed =
    useSearch({
      strict: false,
      select: (s) => (s as { embed?: boolean }).embed,
    }) === true
  if (embed) {
    return (
      <main className="min-h-svh bg-transparent">
        <Outlet />
      </main>
    )
  }
  return <PublicLayout />
}
