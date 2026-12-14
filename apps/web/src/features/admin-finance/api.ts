import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  BankLineView,
  BankUploadResult,
  BillingPlan,
  BillingRunView,
  BillingSettingsView,
  CollectionBatchView,
  CollectionItemView,
  CollectionPreview,
  CreateCollectionInput,
  CreateDuesRuleInput,
  CreateInvoiceInput,
  CreateMandateInput,
  CreateMembershipTierInput,
  DebtorList,
  DuesRuleView,
  FinanceOverview,
  InvoiceDetail,
  InvoiceView,
  MandateView,
  MarkInvoicePaidInput,
  MemberTabView,
  Page,
  TabActivityDetail,
  TabOverview,
  TabPlan,
  TabRunParams,
  UpdateBillingSettingsInput,
  UpdateDuesRuleInput,
  UpdateMembershipTierInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ApiError, api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"

/** What the JSON wire carries: the contract views with `Date` turned into ISO strings. */
export type Wire<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T

export type Invoice = Wire<InvoiceView>
export type InvoiceFull = Wire<InvoiceDetail>
export type DuesRule = Wire<DuesRuleView>
export type Mandate = Wire<MandateView>
export type BillingRun = Wire<BillingRunView>
export type CollectionBatch = Wire<CollectionBatchView>
export type CollectionItem = CollectionItemView
export type BankLine = Wire<BankLineView>
export type Overview = Wire<FinanceOverview>
export type Settings = BillingSettingsView

export interface TierRow {
  id: string
  name: string
  description: string | null
  priceCents: number
  currency: string
  billingInterval: "ONE_TIME" | "MONTHLY" | "QUARTERLY" | "YEARLY"
  selfServe: boolean
  requiresApproval: boolean
  requiresStudentVerification: boolean
  grantsGroupId: string | null
  position: number
  archivedAt: string | null
}

export interface BankStatementRow {
  id: string
  filename: string
  accountIban: string | null
  statementRef: string | null
  fromDate: string | null
  toDate: string | null
  lineCount: number
  newCount: number
  duplicateCount: number
  matchedCount: number
  unmatchedCount: number
  createdAt: string
}

export interface MemberHit {
  id: string
  displayName: string
  email: string
}

type Key = readonly unknown[]
const fk = (tenantId: string, ...rest: unknown[]): Key => [
  ...queryKeys.billing.all(tenantId),
  "finance",
  ...rest,
]

/** After any write the money picture changes everywhere; one prefix refreshes it all. */
function useRefreshBilling() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.billing.all(tenantId) })
}

function useCursorList<T, P extends object>(
  key: Key,
  path: string,
  params: P,
  options: { enabled?: boolean; limit?: number } = {}
) {
  return useInfiniteQuery({
    queryKey: [...key, params],
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<T> & Record<string, unknown>>(path, {
        query: {
          ...(params as Record<string, string | number | boolean | undefined>),
          limit: options.limit ?? 25,
          cursor: pageParam,
        },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: options.enabled ?? true,
  })
}

export function flatten<T>(data: { pages: { items: T[] }[] } | undefined): T[] {
  return data?.pages.flatMap((page) => page.items) ?? []
}

// --- Overview and debtors -----------------------------------------------------

export function useOverview() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "overview"),
    queryFn: ({ signal }) => api.get<Overview>("/finance/overview", { signal }),
  })
}

export interface DebtorParams {
  bucket?: string | undefined
  overdueOnly?: boolean | undefined
  hasMandate?: boolean | undefined
  q?: string | undefined
  minOpenCents?: number | undefined
  sort: "openCents" | "oldest" | "name"
  direction: "asc" | "desc"
}

export type DebtorPage = Wire<DebtorList>

export function useDebtors(params: DebtorParams) {
  const { tenantId } = useTenant()
  return useCursorList<DebtorPage["items"][number], DebtorParams>(
    fk(tenantId, "debtors"),
    "/finance/debtors",
    params
  )
}

// --- Dues rules and tiers ---------------------------------------------------------

export function useDuesRules() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "dues-rules"),
    queryFn: ({ signal }) =>
      api.get<{ items: DuesRule[] }>("/billing/dues-rules", { signal }),
    select: (data) => data.items,
  })
}

export function useCreateDuesRule() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (input: CreateDuesRuleInput) =>
      api.post<DuesRule>("/billing/dues-rules", input),
    onSuccess: refresh,
  })
}

export function useUpdateDuesRule() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateDuesRuleInput & { id: string }) =>
      api.patch<DuesRule>(`/billing/dues-rules/${id}`, input),
    onSuccess: refresh,
  })
}

export function useArchiveDuesRule() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/billing/dues-rules/${id}`),
    onSuccess: refresh,
    onError: toastError,
  })
}

export interface DuesExample {
  amountCents: number
  listAmountCents?: number
  discount?: "age" | "pro_rata" | "both" | null
  periodStart: string
  periodEnd: string
}

export function useDuesExample(
  body: Record<string, unknown> | null,
  enabled: boolean
) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "dues-example", body),
    queryFn: ({ signal }) =>
      api.post<DuesExample>("/billing/dues-rules/example", body, { signal }),
    enabled: enabled && body !== null,
    retry: false,
    staleTime: 60_000,
  })
}

export function useTiers(includeArchived = false) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "tiers", includeArchived),
    queryFn: ({ signal }) =>
      api.get<Page<TierRow>>("/tiers", {
        query: { limit: 100, includeArchived },
        signal,
      }),
    select: (data) => data.items,
  })
}

export function useCreateTier() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (input: CreateMembershipTierInput) =>
      api.post<TierRow>("/tiers", input),
    onSuccess: refresh,
  })
}

export function useUpdateTier() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({
      id,
      ...input
    }: UpdateMembershipTierInput & { id: string }) =>
      api.patch<TierRow>(`/tiers/${id}`, input),
    onSuccess: refresh,
  })
}

export function useArchiveTier() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/tiers/${id}`),
    onSuccess: refresh,
    onError: toastError,
  })
}

// --- Billing runs -------------------------------------------------------------------

export type Plan = Wire<BillingPlan>

export function useRunPreview() {
  return useMutation({
    mutationFn: (params: Record<string, unknown>) =>
      api.post<Plan>("/billing/runs/preview", params),
  })
}

export function useCreateRun() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (params: Record<string, unknown>) =>
      api.post<BillingRun>("/billing/runs", params),
    onSuccess: refresh,
  })
}

const ACTIVE_RUN = new Set(["PENDING", "RUNNING"])

/** Polls every 2s while any run is still working in the background. */
export function useRuns() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "runs"),
    queryFn: ({ signal }) =>
      api.get<Page<BillingRun>>("/billing/runs", {
        query: { limit: 50 },
        signal,
      }),
    select: (data) => data.items,
    refetchInterval: (query) =>
      query.state.data?.items.some((run) => ACTIVE_RUN.has(run.status))
        ? 2000
        : false,
  })
}

export function useRun(id: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "run", id),
    queryFn: ({ signal }) =>
      api.get<BillingRun>(`/billing/runs/${id}`, { signal }),
    enabled: id !== null,
    refetchInterval: (query) =>
      query.state.data && ACTIVE_RUN.has(query.state.data.status)
        ? 1500
        : false,
  })
}

// --- Invoices --------------------------------------------------------------------------

export interface InvoiceParams {
  status?: string | undefined
  overdue?: boolean | undefined
  memberId?: string | undefined
  runId?: string | undefined
  q?: string | undefined
}

export function useInvoices(params: InvoiceParams, enabled = true) {
  const { tenantId } = useTenant()
  return useCursorList<Invoice, InvoiceParams>(
    fk(tenantId, "invoices"),
    "/billing/invoices",
    params,
    { enabled }
  )
}

export function useInvoice(id: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "invoice", id),
    queryFn: ({ signal }) =>
      api.get<InvoiceFull>(`/billing/invoices/${id}`, { signal }),
    enabled: id !== null,
  })
}

export function useCreateInvoice() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (input: Partial<CreateInvoiceInput>) =>
      api.post<Invoice>("/billing/invoices", input),
    onSuccess: refresh,
  })
}

export function useInvoiceAction() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({
      id,
      action,
      body,
    }: {
      id: string
      action: "void" | "credit" | "mark-paid" | "resend"
      body?: { reason?: string } | Partial<MarkInvoicePaidInput>
    }) => api.post<unknown>(`/billing/invoices/${id}/${action}`, body ?? {}),
    onSuccess: refresh,
    onError: toastError,
  })
}

// --- Mandates ----------------------------------------------------------------------------

export interface MandateParams {
  status?: string | undefined
  sequence?: string | undefined
  memberId?: string | undefined
}

export function useMandates(params: MandateParams) {
  const { tenantId } = useTenant()
  return useCursorList<Mandate, MandateParams>(
    fk(tenantId, "mandates"),
    "/finance/mandates",
    params
  )
}

export function useCreateMandate() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (input: Partial<CreateMandateInput>) =>
      api.post<Mandate>("/finance/mandates", input),
    onSuccess: refresh,
  })
}

export function useRevokeMandate() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string | undefined }) =>
      api.post(`/finance/mandates/${id}/revoke`, { reason }),
    onSuccess: refresh,
    onError: toastError,
  })
}

// --- Collections ------------------------------------------------------------------------------

export type Preview = Wire<CollectionPreview>

export function useCollections() {
  const { tenantId } = useTenant()
  return useCursorList<CollectionBatch, Record<string, never>>(
    fk(tenantId, "collections"),
    "/finance/collections",
    {}
  )
}

export function useCollection(id: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "collection", id),
    queryFn: ({ signal }) =>
      api.get<CollectionBatch & { items: CollectionItem[] }>(
        `/finance/collections/${id}`,
        { signal }
      ),
    enabled: id !== null,
  })
}

export function useCollectionPreview() {
  return useMutation({
    mutationFn: (
      input: Partial<CreateCollectionInput> | Record<string, unknown>
    ) => api.post<Preview>("/finance/collections/preview", input),
  })
}

export function useCreateCollection() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      api.post<CollectionBatch>("/finance/collections", input),
    onSuccess: refresh,
  })
}

export function useCollectionAction() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string
      action: "submit" | "processed" | "cancel"
    }) => api.post<unknown>(`/finance/collections/${id}/${action}`),
    onSuccess: refresh,
    onError: toastError,
  })
}

export function useReverseItem() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({
      batchId,
      itemId,
      ...body
    }: {
      batchId: string
      itemId: string
      reason?: string | undefined
      reasonCode?: string | undefined
    }) =>
      api.post(`/finance/collections/${batchId}/items/${itemId}/reverse`, body),
    onSuccess: refresh,
    onError: toastError,
  })
}

// --- Bank -----------------------------------------------------------------------------------------

export function useStatements() {
  const { tenantId } = useTenant()
  return useCursorList<BankStatementRow, Record<string, never>>(
    fk(tenantId, "statements"),
    "/finance/bank/statements",
    {}
  )
}

export interface LineParams {
  status?: string | undefined
  statementId?: string | undefined
}

export function useBankLines(params: LineParams, enabled = true) {
  const { tenantId } = useTenant()
  return useCursorList<BankLine, LineParams>(
    fk(tenantId, "bank-lines"),
    "/finance/bank/lines",
    params,
    { enabled, limit: 50 }
  )
}

export function useUploadStatement() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: async (file: File): Promise<BankUploadResult> => {
      let response: Response
      try {
        response = await fetch(
          `/api/finance/bank/statements?filename=${encodeURIComponent(file.name)}`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/octet-stream" },
            body: file,
          }
        )
      } catch {
        throw new ApiError({
          status: 0,
          code: "network_error",
          message: "Could not reach the server",
        })
      }
      if (!response.ok) {
        let payload: { error?: { code?: string; message?: string } } = {}
        try {
          payload = (await response.json()) as typeof payload
        } catch {
          // keep the generic error below
        }
        throw new ApiError({
          status: response.status,
          code: payload.error?.code ?? "unknown_error",
          message: payload.error?.message ?? "Upload failed",
        })
      }
      return (await response.json()) as BankUploadResult
    },
    onSuccess: refresh,
  })
}

export function useMatchLine() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({ id, invoiceId }: { id: string; invoiceId: string }) =>
      api.post(`/finance/bank/unmatched/${id}/match`, { invoiceId }),
    onSuccess: refresh,
    onError: toastError,
  })
}

export function useIgnoreLine() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({
      id,
      note,
      inJournal,
    }: {
      id: string
      note?: string | undefined
      inJournal?: boolean | undefined
    }) => api.post(`/finance/bank/unmatched/${id}/ignore`, { note, inJournal }),
    onSuccess: refresh,
    onError: toastError,
  })
}

// --- Settings and pickers ------------------------------------------------------------------------------

export function useBillingSettings() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "settings"),
    queryFn: ({ signal }) => api.get<Settings>("/settings/billing", { signal }),
  })
}

export function useUpdateBillingSettings() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (input: Partial<UpdateBillingSettingsInput>) =>
      api.put<Settings>("/settings/billing", input),
    onSuccess: refresh,
  })
}

export function useMemberSearch(q: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.members_search(tenantId, `finance:${q}`),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<MemberHit>>("/members", {
          query: { q, limit: 8 },
          signal,
        })
      ).items,
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  })
}

// --- Activity tab ------------------------------------------------------------------------------

export type TabOverviewData = TabOverview
export type TabPlanData = TabPlan
export type TabActivity = Wire<TabActivityDetail>
export type MemberTab = MemberTabView
export type TabRunInput = Partial<TabRunParams>

export function useTabOverview() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "tab", "overview"),
    queryFn: ({ signal }) =>
      api.get<TabOverview>("/billing/tab/overview", { signal }),
  })
}

export function useMemberTab(memberId: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "tab", "member", memberId),
    queryFn: ({ signal }) =>
      api.get<MemberTabView>(`/billing/tab/members/${memberId}`, { signal }),
    enabled: memberId !== null,
  })
}

export function useActivityTab(activityId: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: fk(tenantId, "tab", "activity", activityId),
    queryFn: ({ signal }) =>
      api.get<TabActivity>(`/billing/tab/activities/${activityId}`, { signal }),
    enabled: activityId !== null,
  })
}

/** Dry run: who would be billed and who is skipped, without writing anything. */
export function useTabPreview() {
  return useMutation({
    mutationFn: (params: TabRunInput) =>
      api.post<TabPlan>("/billing/tab/preview", params),
  })
}

/** "Bill now": starts a tab run in the background (202 with the run). */
export function useCreateTabRun() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: (params: TabRunInput) =>
      api.post<BillingRun>("/billing/tab/runs", params),
    onSuccess: refresh,
  })
}

export function useWriteOffTab() {
  const refresh = useRefreshBilling()
  return useMutation({
    mutationFn: ({
      memberId,
      reason,
    }: {
      memberId: string
      reason?: string | undefined
    }) =>
      api.post<{ writtenOff: number }>(
        `/billing/tab/members/${memberId}/write-off`,
        {
          ...(reason ? { reason } : {}),
        }
      ),
    onSuccess: refresh,
  })
}

/**
 * The bookkeeping journal as CSV. Fetched as a blob (not a plain link) so a
 * refused range comes back as an error message instead of a JSON page.
 */
export function useDownloadJournal() {
  return useMutation({
    mutationFn: async ({ from, to }: { from: string; to: string }) => {
      const query = new URLSearchParams({ from, to }).toString()
      let response: Response
      try {
        response = await fetch(`/api/billing/journal?${query}`, {
          credentials: "include",
          headers: { Accept: "text/csv, application/json" },
        })
      } catch {
        throw new ApiError({
          status: 0,
          code: "network_error",
          message: "Could not reach the server",
        })
      }
      if (!response.ok) {
        let payload: {
          error?: {
            code?: string
            message?: string
            details?: { path: string; message: string }[]
          }
        } = {}
        try {
          payload = (await response.json()) as typeof payload
        } catch {
          // keep the generic error below
        }
        throw new ApiError({
          status: response.status,
          code: payload.error?.code ?? "unknown_error",
          message: payload.error?.message ?? "Download failed",
          ...(payload.error?.details ? { details: payload.error.details } : {}),
        })
      }
      const disposition = response.headers.get("Content-Disposition") ?? ""
      const filename =
        /filename="([^"]+)"/.exec(disposition)?.[1] ??
        `journal-${from}-${to}.csv`
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = filename
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      return filename
    },
  })
}
