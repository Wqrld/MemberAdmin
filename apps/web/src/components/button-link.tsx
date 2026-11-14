import { Link, type LinkProps } from "@tanstack/react-router"
import { Button } from "@/components/ui/button"

/**
 * A button that navigates.
 *
 * `nativeButton={false}` tells Base UI the rendered element is an anchor, not a
 * `<button>` — without it every link-shaped button logs an accessibility
 * warning. Wrapping it once means no call site has to remember.
 */
export function ButtonLink({
  to,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { to: LinkProps["to"] }) {
  return (
    <Button nativeButton={false} render={<Link to={to} />} {...props}>
      {children}
    </Button>
  )
}
