/**
 * Expense claims (declaraties) and their payouts, for whoever holds
 * `expenses:manage`. The member's own claims live in `features/expenses`.
 */
import * as React from "react"
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import {
  apiErrorSchema,
  type CreateExpenseCategoryInput,
  type ExpenseCategoryView,
  type ExpenseClaimDetail,
  type ExpenseClaimStatus,
  type ExpenseClaimSummary,
  type Page,
  type PayoutBatchDetail,
  type PayoutBatchView,
  type PayoutPreview,
  type UpdateExpenseCategoryInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ApiError, api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import type { Wire } from "./api"

export type Claim = ExpenseClaimSummary
export type ClaimFull = ExpenseClaimDetail
export type Category = ExpenseCategoryView
export type PayoutBatch = Wire<PayoutBatchView>
export type PayoutBatchFull = Wire<PayoutBatchDetail>
export type PayoutPlan = PayoutPreview

type Key = readonly unknown[]
const ek = (tenantId: string, ...rest: unknown[]): Key => [
  "t",
  tenantId,
  "expenses",
  "admin",
  ...rest,
]

/**
 * A decision moves a claim between queues, the payouts, the attention counter
 * and the member's own list: refresh every expenses key and the counter.
 */
function useRefreshExpenses() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["t", tenantId, "expenses"] }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.admin.attention(tenantId),
      }),
    ])
}

/**
 * One Idempotency-Key per distinct request body: a double tap or a retry of the
 * same request is answered once by the API, while changing the input (which the
 * API would refuse under the old key) gets a fresh key.
 */
export function useIdempotencyKey() {
  const ref = React.useRef<{ body: string; key: string } | null>(null)
  return React.useCallback((body: unknown) => {
    const text = JSON.stringify(body ?? null)
    if (ref.current?.body !== text)
      ref.current = { body: text, key: crypto.randomUUID() }
    return ref.current.key
  }, [])
}

/** POST with an Idempotency-Key header (the shared client sends no custom headers). */
async function postIdempotent<T>(
  path: string,
  body: unknown,
  key: string
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body ?? {}),
    })
  } catch {
    throw new ApiError({
      status: 0,
      code: "network_error",
      message: "Could not reach the server",
    })
  }
  if (!response.ok) {
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      payload = undefined
    }
    const parsed = apiErrorSchema.safeParse(payload)
    throw new ApiError(
      parsed.success
        ? { status: response.status, ...parsed.data.error }
        : {
            status: response.status,
            code: response.status >= 500 ? "internal_error" : "unknown_error",
            message: response.statusText || "Request failed",
          }
    )
  }
  return (await response.json()) as T
}

// --- Claims -------------------------------------------------------------------------------

export interface ClaimParams {
  status?: ExpenseClaimStatus | undefined
  memberId?: string | undefined
  committeeId?: string | undefined
  categoryId?: string | undefined
  from?: string | undefined
  to?: string | undefined
}

export function useClaims(params: ClaimParams) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: [...ek(tenantId, "claims"), params],
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<Claim>>("/expenses/claims", {
        query: { ...params, limit: 25, cursor: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function useClaim(id: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ek(tenantId, "claim", id),
    queryFn: ({ signal }) =>
      api.get<ClaimFull>(`/expenses/claims/${id}`, { signal }),
    enabled: id !== null,
    // Receipt links are signed for an hour; refetching keeps them fresh.
    staleTime: 5 * 60_000,
  })
}

export type ClaimDecision =
  | { action: "approve"; updatedAt: string }
  | { action: "reject" | "return"; reason: string }

export function useDecideClaim() {
  const refresh = useRefreshExpenses()
  return useMutation({
    mutationFn: ({ id, ...decision }: ClaimDecision & { id: string }) =>
      decision.action === "approve"
        ? api.post<ClaimFull>(`/expenses/claims/${id}/approve`, {
            updatedAt: decision.updatedAt,
          })
        : api.post<ClaimFull>(`/expenses/claims/${id}/${decision.action}`, {
            reason: decision.reason,
          }),
    onSettled: refresh,
  })
}

export function useMarkClaimPaid() {
  const refresh = useRefreshExpenses()
  const keyFor = useIdempotencyKey()
  return useMutation({
    mutationFn: ({ id, paidOn }: { id: string; paidOn: string }) =>
      postIdempotent<ClaimFull>(
        `/expenses/claims/${id}/mark-paid`,
        { paidOn },
        keyFor({ id, paidOn })
      ),
    onSettled: refresh,
  })
}

// --- Categories -------------------------------------------------------------------------------

export function useCategories(includeArchived = false) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ek(tenantId, "categories", includeArchived),
    queryFn: ({ signal }) =>
      api.get<{ items: Category[] }>("/expenses/categories", {
        query: { includeArchived },
        signal,
      }),
    select: (data) => data.items,
    staleTime: 60_000,
  })
}

export function useCreateCategory() {
  const refresh = useRefreshExpenses()
  return useMutation({
    mutationFn: (input: CreateExpenseCategoryInput) =>
      api.post<Category>("/expenses/categories", input),
    onSuccess: refresh,
  })
}

export function useUpdateCategory() {
  const refresh = useRefreshExpenses()
  return useMutation({
    mutationFn: ({
      id,
      ...input
    }: UpdateExpenseCategoryInput & { id: string }) =>
      api.patch<Category>(`/expenses/categories/${id}`, input),
    onSuccess: refresh,
  })
}

// --- Payouts ----------------------------------------------------------------------------------

export function usePayouts() {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: ek(tenantId, "payouts"),
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<PayoutBatch>>("/expenses/payouts", {
        query: { limit: 25, cursor: pageParam },
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function usePayout(id: string | null) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ek(tenantId, "payout", id),
    queryFn: ({ signal }) =>
      api.get<PayoutBatchFull>(`/expenses/payouts/${id}`, { signal }),
    enabled: id !== null,
  })
}

export interface PayoutInput {
  executionDate: string
  claimIds?: string[] | undefined
}

export function usePayoutPreview() {
  return useMutation({
    mutationFn: (input: PayoutInput) =>
      api.post<PayoutPlan>("/expenses/payouts/preview", input),
  })
}

export function useCreatePayout() {
  const refresh = useRefreshExpenses()
  const keyFor = useIdempotencyKey()
  return useMutation({
    mutationFn: (input: PayoutInput) =>
      postIdempotent<PayoutBatchFull>(
        "/expenses/payouts",
        input,
        keyFor(input)
      ),
    onSettled: refresh,
  })
}

export function usePayoutAction() {
  const refresh = useRefreshExpenses()
  return useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string
      action: "submit" | "processed" | "cancel"
    }) => api.post<unknown>(`/expenses/payouts/${id}/${action}`),
    onSettled: refresh,
  })
}

// --- Filter options -------------------------------------------------------------------------

/** Committees for the filter; only fetched when the member may read them. */
export function useCommitteeFilterOptions(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.structure.committees(tenantId), "expense-filter"],
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<{ id: string; name: string }>>("/committees", {
          query: { limit: 100 },
          signal,
        })
      ).items,
    enabled,
    staleTime: 5 * 60_000,
  })
}
