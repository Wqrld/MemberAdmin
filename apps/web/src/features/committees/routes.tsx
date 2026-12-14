import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { requirePermission, requireSession } from "@/app/guards"
import { memberRoute } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

const guard = async ({
  context,
  location,
}: {
  context: { queryClient: Parameters<typeof requireSession>[0] }
  location: { href: string }
}) => {
  const { user } = await requireSession(context.queryClient, location.href)
  requirePermission(user, PERMISSIONS.COMMITTEES_READ)
}

const listRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/committees",
  beforeLoad: guard,
  loader: () => loadNamespaces(["committees"]),
  component: lazyRouteComponent(
    () => import("./pages/committees-page"),
    "CommitteesPage"
  ),
})

const detailRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/committees/$id",
  beforeLoad: guard,
  loader: () => loadNamespaces(["committees"]),
  component: lazyRouteComponent(
    () => import("./pages/committee-page"),
    "CommitteePage"
  ),
})

export const committeeRoutes = [listRoute, detailRoute]
