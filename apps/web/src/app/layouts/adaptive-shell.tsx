import { PublicLayout } from "@/app/layouts/public-layout"
import { MemberLayout } from "@/app/layouts/app-shell"
import { SessionProvider, useSessionState } from "@/app/session"

/**
 * For URLs that serve visitors and members alike (`/`, `/activities/:id`): the
 * member shell for a signed-in member, the public frame for everyone else.
 * The session was resolved by the route's `beforeLoad`, so there is no flash.
 */
export function AdaptiveShell({ children }: { children: React.ReactNode }) {
  const state = useSessionState()
  if (state.status === "authenticated") {
    return (
      <SessionProvider>
        <MemberLayout>{children}</MemberLayout>
      </SessionProvider>
    )
  }
  return <PublicLayout>{children}</PublicLayout>
}
