import { AdaptiveShell } from "@/app/layouts/adaptive-shell"
import { useSessionState } from "@/app/session"
import { DashboardPage } from "@/features/dashboard/pages/dashboard-page"
import { LandingPage } from "./landing-page"

/**
 * `/` is two pages: the association's public face for visitors and the
 * dashboard for signed-in members, inside whichever shell fits.
 */
export function HomePage() {
  const signedIn = useSessionState().status === "authenticated"
  return (
    <AdaptiveShell>
      {signedIn ? <DashboardPage /> : <LandingPage />}
    </AdaptiveShell>
  )
}
