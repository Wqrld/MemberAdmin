import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import * as React from "react"
import type { Page } from "@memberadmin/contracts"
import { useSessionState } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { useModule } from "@/app/modules"

export type ActivityStatus = "DRAFT" | "PUBLISHED" | "CANCELLED" | "COMPLETED"
export type ActivityVisibility = "PUBLIC" | "MEMBERS" | "RESTRICTED"

/** Wire shape of an activity from `GET /api/activities[/:id]` (dates are ISO strings). */
interface ActivityDto {
  id: string
  seriesId: string | null
  status: ActivityStatus
  title: string
  description: string | null
  category: string | null
  startsAt: string
  endsAt: string
  timezone: string
  allDay: boolean
  locationName: string | null
  locationAddress: string | null
  capacity: number | null
  registeredCount: number
  waitlistCount: number
  waitlistEnabled: boolean
  signupOpensAt: string | null
  signupClosesAt: string | null
  cancellationDeadline: string | null
  priceCents: number | null
  currency: string
  requiresPayment: boolean
  visibility: ActivityVisibility
  collectAvailability: boolean
  committeeId: string | null
  /** Set for a team training: answered on the team page, not signed up for. */
  teamId?: string | null
  cancelledAt: string | null
  cancellationReason: string | null
  /** B4: caller-specific extras (absent for anonymous visitors). */
  committeeName?: string | null
  mySignup?: MySignupDto | null
  myAvailability?: {
    response: "YES" | "NO" | "MAYBE"
    comment: string | null
  } | null
  /** Detail endpoint only, for editors. */
  audiences?: Array<{ kind: "GROUP" | "COMMITTEE" | "ROLE"; id: string }>
}

export interface MySignupDto {
  status: "REGISTERED" | "WAITLISTED" | "CANCELLED" | "ATTENDED" | "NO_SHOW"
  waitlistPosition: number | null
  guestCount: number
  registeredAt: string
}

/** A cancelled signup row is history, not membership. */
const ACTIVE_SIGNUP = new Set([
  "REGISTERED",
  "WAITLISTED",
  "ATTENDED",
  "NO_SHOW",
])

type DateKeys =
  | "startsAt"
  | "endsAt"
  | "signupOpensAt"
  | "signupClosesAt"
  | "cancellationDeadline"
  | "cancelledAt"

export interface Activity extends Omit<
  ActivityDto,
  DateKeys | "committeeName" | "mySignup" | "myAvailability"
> {
  committeeName: string | null
  mySignup: MySignupDto | null
  myAvailability: NonNullable<ActivityDto["myAvailability"]> | null
  startsAt: Date
  endsAt: Date
  signupOpensAt: Date | null
  signupClosesAt: Date | null
  cancellationDeadline: Date | null
  cancelledAt: Date | null
  /** Registered, waitlisted or attended: from the caller's own `mySignup`. */
  signedUp: boolean
}

const date = (value: string | null) => (value ? new Date(value) : null)

export function parseActivity(dto: ActivityDto): Activity {
  return {
    ...dto,
    committeeName: dto.committeeName ?? null,
    mySignup: dto.mySignup ?? null,
    myAvailability: dto.myAvailability ?? null,
    signedUp: !!dto.mySignup && ACTIVE_SIGNUP.has(dto.mySignup.status),
    startsAt: new Date(dto.startsAt),
    endsAt: new Date(dto.endsAt),
    signupOpensAt: date(dto.signupOpensAt),
    signupClosesAt: date(dto.signupClosesAt),
    cancellationDeadline: date(dto.cancellationDeadline),
    cancelledAt: date(dto.cancelledAt),
  }
}

export interface ActivityFilters {
  from?: Date | undefined
  to?: Date | undefined
  status?: ActivityStatus | undefined
  category?: string | undefined
  /** Only send `true`: the API reads "false" as true (backend follow-up F5). */
  mine?: true | undefined
  committeeId?: string | undefined
}

function filterQuery(filters: ActivityFilters) {
  return {
    from: filters.from,
    to: filters.to,
    status: filters.status,
    category: filters.category,
    committeeId: filters.committeeId,
    mine: filters.mine,
  }
}

/** Anonymous and signed-in callers see different activities, so they cache apart. */
export function useAudience(): "anon" | "member" {
  return useSessionState().status === "authenticated" ? "member" : "anon"
}

/**
 * A filtered list of activities, paged by cursor. `autoLoadAll` walks every
 * page (month views need the whole range); otherwise callers use `fetchNextPage`.
 */
export function useActivityList(
  filters: ActivityFilters,
  options: { autoLoadAll?: boolean; enabled?: boolean; pageSize?: number } = {}
) {
  const { tenantId } = useTenant()
  const audience = useAudience()
  const { autoLoadAll = false, enabled = true, pageSize = 50 } = options

  const query = useInfiniteQuery({
    queryKey: queryKeys.activities.list(tenantId, audience, {
      ...filters,
      pageSize,
    }),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<ActivityDto>>("/activities", {
        query: { ...filterQuery(filters), limit: pageSize, cursor: pageParam },
        signal,
        offline: true, // the agenda keeps working from a saved copy
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  })

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query
  React.useEffect(() => {
    if (autoLoadAll && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [autoLoadAll, hasNextPage, isFetchingNextPage, fetchNextPage])

  const items = React.useMemo(
    () =>
      query.data?.pages.flatMap((page) => page.items.map(parseActivity)) ?? [],
    [query.data]
  )

  return { ...query, items }
}

/** Activities for a range; each item carries the member's own `mySignup`. */
export function useAgenda(
  filters: ActivityFilters,
  options: { autoLoadAll?: boolean } = {}
) {
  return useActivityList(filters, options)
}

export function useActivity(id: string) {
  const { tenantId } = useTenant()
  const audience = useAudience()
  return useQuery({
    queryKey: queryKeys.activities.detail(tenantId, audience, id),
    queryFn: async ({ signal }) =>
      parseActivity(
        await api.get<ActivityDto>(`/activities/${id}`, {
          signal,
          offline: true,
        })
      ),
  })
}

/** What the caller's own signup looks like (status and waitlist position). */
export interface SignupResult {
  status: MySignupDto["status"]
  waitlistPosition: number | null
}

export function signupState(activity: Activity): SignupResult | undefined {
  const mine = activity.mySignup
  return mine && ACTIVE_SIGNUP.has(mine.status)
    ? { status: mine.status, waitlistPosition: mine.waitlistPosition }
    : undefined
}

export function useSignup() {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  return useMutation({
    mutationFn: (input: {
      activityId: string
      guestCount?: number
      comment?: string
    }) =>
      api.post<{
        signupId: string
        status: "REGISTERED" | "WAITLISTED"
        waitlistPosition: number | null
        chargeId: string | null
        /** The cost went on the member's activity tab (billed afterwards), not a charge to pay now. */
        onTab?: boolean
      }>(`/activities/${input.activityId}/signups`, {
        guestCount: input.guestCount ?? 0,
        ...(input.comment ? { comment: input.comment } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.activities.all(tenantId),
        refetchType: "active",
      })
      void queryClient.invalidateQueries({
        queryKey: queryKeys.billing.all(tenantId),
      })
    },
    onError: toastError,
  })
}

export function useCancelSignup() {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  return useMutation({
    mutationFn: (input: { activityId: string; reason?: string }) =>
      api.delete(`/activities/${input.activityId}/signups/me`, {
        body: input.reason ? { reason: input.reason } : {},
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.activities.all(tenantId),
        refetchType: "active",
      })
      void queryClient.invalidateQueries({
        queryKey: queryKeys.billing.all(tenantId),
      })
    },
    onError: toastError,
  })
}

export function useSetAvailability() {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  return useMutation({
    mutationFn: (input: {
      activityId: string
      response: "YES" | "NO" | "MAYBE"
      comment?: string
    }) =>
      api.put(`/activities/${input.activityId}/availability`, {
        response: input.response,
        ...(input.comment ? { comment: input.comment } : {}),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.activities.all(tenantId),
        refetchType: "active",
      }),
    onError: toastError,
  })
}

/**
 * Upcoming published activities the member can see, flagged with the ones they
 * are signed up for. Used by the dashboard.
 */
export function useUpcomingActivities() {
  const { tenantId } = useTenant()
  const enabled = useModule("activities")
  return useQuery({
    enabled,
    queryKey: queryKeys.activities.upcoming(tenantId),
    queryFn: async ({ signal }): Promise<Activity[]> => {
      const all = await api.get<Page<ActivityDto>>("/activities", {
        query: { from: new Date(), status: "PUBLISHED", limit: 20 },
        signal,
      })
      return all.items.map(parseActivity)
    },
  })
}
