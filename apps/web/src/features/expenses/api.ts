import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  CreateExpenseClaimInput,
  ExpenseCategoryView,
  ExpenseClaimDetail,
  ExpenseClaimSummary,
  Page,
  UpdateExpenseClaimInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { uploadFile } from "@/lib/upload-file"

/** Request bodies as sent: dates stay YYYY-MM-DD strings, the API coerces them. */
type Body<T> = {
  [K in keyof T]: T[K] extends Date
    ? string
    : T[K] extends Array<infer U>
      ? Array<Body<U>>
      : T[K]
}
export type ClaimCreateBody = Body<CreateExpenseClaimInput>
export type ClaimUpdateBody = Body<UpdateExpenseClaimInput>

const keys = {
  all: (tenantId: string) => ["t", tenantId, "expenses"] as const,
  mine: (tenantId: string) =>
    ["t", tenantId, "expenses", "claims", "me"] as const,
  claim: (tenantId: string, id: string) =>
    ["t", tenantId, "expenses", "claim", id] as const,
  categories: (tenantId: string) =>
    ["t", tenantId, "expenses", "categories"] as const,
  activities: (tenantId: string) =>
    ["t", tenantId, "expenses", "linkable-activities"] as const,
}

// --- Claims -----------------------------------------------------------------------

export function useMyClaims() {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: keys.mine(tenantId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<ExpenseClaimSummary>>("/expenses/claims/me", {
        query: { limit: 25, cursor: pageParam },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

export function useClaim(id: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: keys.claim(tenantId, id),
    queryFn: ({ signal }) =>
      api.get<ExpenseClaimDetail>(`/expenses/claims/${id}`, { signal }),
    // Receipt links are signed for an hour; refresh well before they expire.
    refetchInterval: 30 * 60_000,
  })
}

function useClaimSaved() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return (claim: ExpenseClaimDetail, profileChanged = false) => {
    queryClient.setQueryData(keys.claim(tenantId, claim.id), claim)
    void queryClient.invalidateQueries({ queryKey: keys.mine(tenantId) })
    if (profileChanged)
      void queryClient.invalidateQueries({
        queryKey: queryKeys.members.me(tenantId),
      })
  }
}

export function useCreateClaim() {
  const saved = useClaimSaved()
  return useMutation({
    mutationFn: (body: ClaimCreateBody) =>
      api.post<ExpenseClaimDetail>("/expenses/claims/me", body),
    onSuccess: (claim, body) => saved(claim, body.saveIbanToProfile === true),
  })
}

export function useUpdateClaim(id: string) {
  const saved = useClaimSaved()
  return useMutation({
    mutationFn: (body: ClaimUpdateBody) =>
      api.patch<ExpenseClaimDetail>(`/expenses/claims/${id}`, body),
    onSuccess: (claim, body) => saved(claim, body.saveIbanToProfile === true),
  })
}

export function useWithdrawClaim(id: string) {
  const saved = useClaimSaved()
  return useMutation({
    mutationFn: () =>
      api.post<ExpenseClaimDetail>(`/expenses/claims/${id}/withdraw`),
    onSuccess: (claim) => saved(claim),
  })
}

export function useResubmitClaim(id: string) {
  const saved = useClaimSaved()
  return useMutation({
    mutationFn: () =>
      api.post<ExpenseClaimDetail>(`/expenses/claims/${id}/resubmit`),
    onSuccess: (claim) => saved(claim),
  })
}

// --- What the form needs --------------------------------------------------------------

export function useExpenseCategories() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: keys.categories(tenantId),
    queryFn: ({ signal }) =>
      api.get<{ items: ExpenseCategoryView[] }>("/expenses/categories", {
        signal,
      }),
    select: ({ items }) => items.filter((category) => !category.archived),
    staleTime: 5 * 60_000,
  })
}

/** The parts of `GET /api/members/me` the claim form uses (same cache entry as the profile page). */
export interface OwnPayoutDetail {
  id: string
  firstName: string
  namePrefix: string | null
  lastName: string
  iban: string | null
  ibanMasked: string | null
  accountHolder: string | null
  committees: Array<{
    committeeId: string
    name: string
    startedAt: string
    endedAt: string | null
  }>
}

export function useOwnPayoutDetail() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.members.me(tenantId),
    queryFn: ({ signal }) =>
      api.get<OwnPayoutDetail>("/members/me", { signal }),
  })
}

export interface LinkableActivity {
  id: string
  title: string
  startsAt: string
  timezone: string
}

/** Activities a claim can point at: the last half year and the next two months. */
export function useLinkableActivities(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: keys.activities(tenantId),
    enabled,
    queryFn: async ({ signal }) => {
      const day = 24 * 60 * 60_000
      const page = await api.get<Page<LinkableActivity>>("/activities", {
        query: {
          from: new Date(Date.now() - 183 * day).toISOString(),
          to: new Date(Date.now() + 61 * day).toISOString(),
          limit: 100,
        },
        signal,
      })
      return [...page.items].sort((a, b) =>
        b.startsAt.localeCompare(a.startsAt)
      )
    },
    staleTime: 5 * 60_000,
  })
}

/** Private upload with purpose RECEIPT; the server checks type (PDF/image) and size (10 MB). */
export function uploadReceipt(file: File) {
  return uploadFile(file, "RECEIPT", { isPublic: false })
}
