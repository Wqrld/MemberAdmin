import * as React from "react"
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowData,
  type Table as TableInstance,
} from "@tanstack/react-table"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/error-state"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

declare module "@tanstack/react-table" {
  // The type parameters must match the library's declaration even though unused.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /**
     * How the column appears in the stacked mobile list: `title` is the card
     * heading, `hidden` is omitted, anything else becomes a labelled line.
     */
    mobile?: "title" | "hidden"
    className?: string
  }
}

export interface DataListProps<T> {
  columns: ColumnDef<T, unknown>[]
  data: T[]
  getRowId?: (row: T) => string
  isLoading?: boolean
  error?: unknown
  onRetry?: () => void
  /** Rendered instead of the table when there are no rows (use `EmptyState`). */
  empty?: React.ReactNode
  onRowClick?: (row: T) => void
  /** Cursor pagination: the API pages by cursor, so "load more", not page numbers. */
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  onLoadMore?: () => void
  className?: string
}

function useDataList<T>({
  columns,
  data,
  getRowId,
}: DataListProps<T>): TableInstance<T> {
  // TanStack Table returns unmemoizable functions; nothing here is memoized on them.
  // eslint-disable-next-line react-hooks/incompatible-library
  return useReactTable({
    columns,
    data,
    getCoreRowModel: getCoreRowModel(),
    ...(getRowId ? { getRowId } : {}),
  })
}

function LoadMore<T>({
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: DataListProps<T>) {
  const { t } = useTranslation()
  if (!hasNextPage || !onLoadMore) return null
  return (
    <div className="flex justify-center pt-2">
      <Button
        variant="outline"
        onClick={onLoadMore}
        disabled={isFetchingNextPage}
      >
        {t("table.loadMore")}
      </Button>
    </div>
  )
}

/** Shared state handling: error, loading, empty — in that order. */
function listFallback<T>(
  props: DataListProps<T>,
  skeleton: React.ReactNode
): React.ReactNode | null {
  if (props.error)
    return (
      <ErrorState
        error={props.error}
        {...(props.onRetry ? { onRetry: props.onRetry } : {})}
      />
    )
  if (props.isLoading) return skeleton
  if (props.data.length === 0) return props.empty ?? null
  return null
}

export function DataTable<T>(props: DataListProps<T>) {
  const { t } = useTranslation()
  const table = useDataList(props)
  const columnCount = props.columns.length

  const fallback = listFallback(
    props,
    <div className="flex flex-col gap-2" aria-busy>
      {Array.from({ length: 5 }, (_, index) => (
        <Skeleton key={index} className="h-10 w-full" />
      ))}
    </div>
  )
  if (fallback) return <>{fallback}</>
  if (columnCount === 0)
    return (
      <p className="text-sm text-muted-foreground">{t("table.noResults")}</p>
    )

  return (
    <div className={cn("flex flex-col gap-2", props.className)}>
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={header.column.columnDef.meta?.className}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                onClick={
                  props.onRowClick
                    ? () => props.onRowClick?.(row.original)
                    : undefined
                }
                className={cn(props.onRowClick && "cursor-pointer")}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={cell.column.columnDef.meta?.className}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <LoadMore {...props} />
    </div>
  )
}

/** The same column definitions as `DataTable`, stacked into cards for phones. */
function CardList<T>(props: DataListProps<T>) {
  const table = useDataList(props)

  const fallback = listFallback(
    props,
    <div className="flex flex-col gap-2" aria-busy>
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="h-20 w-full" />
      ))}
    </div>
  )
  if (fallback) return <>{fallback}</>

  return (
    <div className={cn("flex flex-col gap-2", props.className)}>
      <ul className="flex flex-col gap-2">
        {table.getRowModel().rows.map((row) => {
          const cells = row
            .getVisibleCells()
            .filter((cell) => cell.column.columnDef.meta?.mobile !== "hidden")
          const title =
            cells.find(
              (cell) => cell.column.columnDef.meta?.mobile === "title"
            ) ?? cells[0]
          const rest = cells.filter((cell) => cell !== title)
          const content = (
            <>
              {title ? (
                <div className="font-medium">
                  {flexRender(title.column.columnDef.cell, title.getContext())}
                </div>
              ) : null}
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                {rest.map((cell) => (
                  <React.Fragment key={cell.id}>
                    <dt className="text-muted-foreground">
                      {typeof cell.column.columnDef.header === "string"
                        ? cell.column.columnDef.header
                        : cell.column.id}
                    </dt>
                    <dd className="min-w-0 truncate text-right">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </dd>
                  </React.Fragment>
                ))}
              </dl>
            </>
          )
          return (
            <li key={row.id} className="rounded-lg border p-3">
              {props.onRowClick ? (
                <button
                  type="button"
                  className="block w-full text-left"
                  onClick={() => props.onRowClick?.(row.original)}
                >
                  {content}
                </button>
              ) : (
                content
              )}
            </li>
          )
        })}
      </ul>
      <LoadMore {...props} />
    </div>
  )
}

/** Table from `md` up, stacked cards below, from one set of column definitions. */
export function ResponsiveList<T>(props: DataListProps<T>) {
  const mobile = useIsMobile()
  return mobile ? <CardList {...props} /> : <DataTable {...props} />
}
