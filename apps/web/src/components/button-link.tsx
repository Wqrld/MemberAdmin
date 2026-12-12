import { Link, type LinkProps } from "@tanstack/react-router"
import type { VariantProps } from "class-variance-authority"
import { buttonVariants } from "@/components/ui/button"

/**
 * A link styled as a button.
 *
 * It renders a real `<a>` (via the router's Link), not a Base UI Button: that
 * would add `role="button"`, so screen readers would announce navigation as an
 * action and Space would not follow it. For links outside the router use
 * `<a className={buttonVariants(...)}>` directly.
 */
export function ButtonLink({
  to,
  variant,
  size,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"a">, "href"> &
  VariantProps<typeof buttonVariants> & { to: LinkProps["to"] }) {
  return (
    <Link
      to={to}
      className={buttonVariants({ variant, size, className })}
      {...props}
    >
      {children}
    </Link>
  )
}
