import { cn } from "@/lib/utils"

/** A rendered email in a sandboxed iframe: no scripts, no navigation out of the page. */
export function MailFrame({
  html,
  title,
  className,
}: {
  html: string
  title: string
  className?: string
}) {
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={html}
      className={cn("h-96 w-full rounded-lg border bg-white", className)}
    />
  )
}
