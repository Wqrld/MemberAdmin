import { Construction } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/**
 * Honest placeholder for a route that exists in the plan but not yet in code.
 *
 * It states what will live here and which build phase it belongs to, so
 * clicking through the navigation gives a true picture of the app's shape
 * rather than a wall of identical "coming soon" panels.
 */
export function PlaceholderPage({
  title,
  phase,
  description,
  contents,
}: {
  title: string
  phase: string
  description: string
  contents: string[]
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            {title}
          </h1>
          <Badge variant="outline">{phase}</Badge>
        </div>
        <p className="text-pretty text-muted-foreground">{description}</p>
      </div>

      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Construction />
          </EmptyMedia>
          <EmptyTitle>Not built yet</EmptyTitle>
          <EmptyDescription>This screen is planned as:</EmptyDescription>
        </EmptyHeader>
        <ul className="flex max-w-md flex-col gap-1.5 text-left text-sm text-muted-foreground">
          {contents.map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="text-[var(--brand-ink)]">
                •
              </span>
              <span className="text-pretty">{line}</span>
            </li>
          ))}
        </ul>
      </Empty>
    </div>
  )
}
