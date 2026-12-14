import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import type {
  CreateTeamInput,
  CreateTeamSeasonInput,
  CreateTrainingInput,
  TeamAttendanceSheet,
  TeamAttendanceStatus,
  TeamCandidate,
  TeamDetail,
  TeamOverview,
  TeamSeasonView,
  TeamStaffRole,
  TeamSummary,
  TeamTrainingView,
  UpdateTeamInput,
  UpdateTrainingInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { useModule } from "@/app/modules"

export type {
  TeamAttendanceSheet,
  TeamAttendanceStatus,
  TeamDetail,
  TeamOverview,
  TeamSeasonView,
  TeamStaffRole,
  TeamSummary,
  TeamTrainingView,
}
export type Availability = "YES" | "NO" | "MAYBE"

/** Every team query hangs under this prefix, so one invalidation refreshes them all. */
const root = (tenantId: string) => ["t", tenantId, "teams"] as const
export const teamKeys = {
  all: root,
  mine: (tenantId: string) => [...root(tenantId), "mine"] as const,
  list: (tenantId: string, seasonId: string | undefined) =>
    [...root(tenantId), "list", seasonId ?? "default"] as const,
  seasons: (tenantId: string) => [...root(tenantId), "seasons"] as const,
  team: (tenantId: string, id: string) => [...root(tenantId), id] as const,
  trainings: (tenantId: string, id: string, scope: string) =>
    [...root(tenantId), id, "trainings", scope] as const,
  sheet: (tenantId: string, id: string, trainingId: string) =>
    [...root(tenantId), id, "sheet", trainingId] as const,
  overview: (tenantId: string, id: string) =>
    [...root(tenantId), id, "overview"] as const,
}

// --- queries ------------------------------------------------------------------

/** Teams the caller plays or trains in (seasons that have not ended). */
export function useMyTeams(enabled = true) {
  const { tenantId } = useTenant()
  const on = useModule("teams")
  return useQuery({
    queryKey: teamKeys.mine(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: TeamSummary[] }>("/teams", {
          query: { mine: true },
          signal,
        })
      ).items,
    enabled: enabled && on,
    staleTime: 60_000,
  })
}

/** Every team of a season, for the board. */
export function useTeamList(seasonId: string | undefined, enabled = true) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: teamKeys.list(tenantId, seasonId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: TeamSummary[] }>("/teams", {
          query: { seasonId, includeArchived: true },
          signal,
        })
      ).items,
    enabled,
  })
}

export function useSeasons(enabled = true) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: teamKeys.seasons(tenantId),
    queryFn: async ({ signal }) =>
      (await api.get<{ items: TeamSeasonView[] }>("/teams/seasons", { signal }))
        .items,
    enabled,
  })
}

export function useTeam(id: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: teamKeys.team(tenantId, id),
    queryFn: ({ signal }) => api.get<TeamDetail>(`/teams/${id}`, { signal }),
  })
}

export function useTrainings(
  teamId: string,
  scope: "upcoming" | "past",
  enabled = true
) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: teamKeys.trainings(tenantId, teamId, scope),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: TeamTrainingView[] }>(
          `/teams/${teamId}/trainings`,
          { query: { scope, limit: scope === "past" ? 20 : 30 }, signal }
        )
      ).items,
    enabled,
  })
}

export function useAttendanceSheet(teamId: string, trainingId: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: teamKeys.sheet(tenantId, teamId, trainingId),
    queryFn: ({ signal }) =>
      api.get<TeamAttendanceSheet>(
        `/teams/${teamId}/trainings/${trainingId}/attendance`,
        { signal }
      ),
  })
}

export function useOverview(teamId: string, enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: teamKeys.overview(tenantId, teamId),
    queryFn: ({ signal }) =>
      api.get<TeamOverview>(`/teams/${teamId}/overview`, { signal }),
    enabled,
  })
}

export function useCandidates(teamId: string, q: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...teamKeys.team(tenantId, teamId), "candidates", q] as const,
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: TeamCandidate[] }>(
          `/teams/${teamId}/candidates`,
          { query: { q }, signal }
        )
      ).items,
    enabled: q.trim().length >= 2,
    staleTime: 15_000,
  })
}

// --- mutations ----------------------------------------------------------------

function useRefresh() {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  return () => {
    void queryClient.invalidateQueries({ queryKey: root(tenantId) })
    // Trainings also appear in the agenda and on the home page.
    void queryClient.invalidateQueries({
      queryKey: ["t", tenantId, "activities"],
    })
  }
}

/** Patches `myAvailability` in every cached training list and "my teams" card at once. */
function patchAnswer(
  queryClient: QueryClient,
  tenantId: string,
  trainingId: string,
  response: Availability
) {
  queryClient.setQueriesData<TeamTrainingView[]>(
    { queryKey: [...root(tenantId)] },
    (old) =>
      Array.isArray(old) && old.every((x) => "startsAt" in x && "expected" in x)
        ? old.map((training) =>
            training.id === trainingId
              ? { ...training, myAvailability: response }
              : training
          )
        : old
  )
  queryClient.setQueryData<TeamSummary[]>(teamKeys.mine(tenantId), (old) =>
    old?.map((team) =>
      team.nextSession?.id === trainingId
        ? {
            ...team,
            nextSession: { ...team.nextSession, myAvailability: response },
          }
        : team
    )
  )
}

/** One tap: optimistic, rolled back by the refetch if the server refuses. */
export function useAnswerTraining(teamId: string) {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (input: {
      trainingId: string
      response: Availability
      comment?: string
    }) =>
      api.put(`/teams/${teamId}/trainings/${input.trainingId}/availability`, {
        response: input.response,
        comment: input.comment,
      }),
    onMutate: (input) =>
      patchAnswer(queryClient, tenantId, input.trainingId, input.response),
    onError: toastError,
    onSettled: refresh,
  })
}

/** Attendance taps save one by one, so a flaky hall connection loses at most one mark. */
export function useSaveAttendance(teamId: string, trainingId: string) {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  const key = teamKeys.sheet(tenantId, teamId, trainingId)
  return useMutation({
    mutationFn: (
      entries: Array<{
        memberId: string
        status: TeamAttendanceStatus | null
        reason?: string | null
      }>
    ) =>
      api.put(`/teams/${teamId}/trainings/${trainingId}/attendance`, {
        entries,
      }),
    onMutate: async (entries) => {
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<TeamAttendanceSheet>(key)
      queryClient.setQueryData<TeamAttendanceSheet>(key, (sheet) =>
        sheet
          ? {
              ...sheet,
              rows: sheet.rows.map((row) => {
                const entry = entries.find((e) => e.memberId === row.memberId)
                return entry
                  ? {
                      ...row,
                      status: entry.status,
                      reason:
                        entry.status === null || entry.status === "PRESENT"
                          ? null
                          : (entry.reason ?? row.reason),
                    }
                  : row
              }),
            }
          : sheet
      )
      return { previous }
    },
    onError: (error, _entries, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous)
      toastError(error)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: root(tenantId) })
    },
  })
}

export function useTeamMutations(teamId: string) {
  const refresh = useRefresh()
  const opts = { onSuccess: refresh, onError: toastError }
  return {
    update: useMutation({
      mutationFn: (body: UpdateTeamInput) =>
        api.patch(`/teams/${teamId}`, body),
      ...opts,
    }),
    archive: useMutation({
      mutationFn: () => api.delete(`/teams/${teamId}`),
      ...opts,
    }),
    restore: useMutation({
      mutationFn: () => api.post(`/teams/${teamId}/restore`),
      ...opts,
    }),
    addPlayer: useMutation({
      mutationFn: (memberId: string) =>
        api.post(`/teams/${teamId}/roster`, { memberId }),
      ...opts,
    }),
    removePlayer: useMutation({
      mutationFn: (memberId: string) =>
        api.delete(`/teams/${teamId}/roster/${memberId}`),
      ...opts,
    }),
    setStaff: useMutation({
      mutationFn: (input: { memberId: string; role: TeamStaffRole }) =>
        api.put(`/teams/${teamId}/staff/${input.memberId}`, {
          role: input.role,
        }),
      ...opts,
    }),
    removeStaff: useMutation({
      mutationFn: (memberId: string) =>
        api.delete(`/teams/${teamId}/staff/${memberId}`),
      ...opts,
    }),
    createTraining: useMutation({
      mutationFn: (
        body: Omit<CreateTrainingInput, "startsAt" | "until"> & {
          startsAt: string
          until?: string | null
        }
      ) =>
        api.post<{ created: number; firstTrainingId: string | null }>(
          `/teams/${teamId}/trainings`,
          body
        ),
      ...opts,
    }),
    updateTraining: useMutation({
      mutationFn: (input: {
        trainingId: string
        body: Omit<UpdateTrainingInput, "startsAt"> & { startsAt?: string }
      }) =>
        api.patch(`/teams/${teamId}/trainings/${input.trainingId}`, input.body),
      ...opts,
    }),
    cancelTraining: useMutation({
      mutationFn: (input: {
        trainingId: string
        reason?: string
        notify: boolean
      }) =>
        api.post(`/teams/${teamId}/trainings/${input.trainingId}/cancel`, {
          reason: input.reason,
          notify: input.notify,
        }),
      ...opts,
    }),
  }
}

/** Board mutations that are not about one team. */
export function useTeamAdminMutations() {
  const refresh = useRefresh()
  const opts = { onSuccess: refresh, onError: toastError }
  return {
    createTeam: useMutation({
      mutationFn: (body: CreateTeamInput) =>
        api.post<TeamDetail>("/teams", body),
      ...opts,
    }),
    createSeason: useMutation({
      mutationFn: (body: CreateTeamSeasonInput) =>
        api.post<TeamSeasonView>("/teams/seasons", body),
      ...opts,
    }),
    rollover: useMutation({
      mutationFn: (input: {
        teamId: string
        seasonId: string
        keepRoster: boolean
        keepStaff: boolean
      }) =>
        api.post<{ teamId: string; copied: number; skipped: number }>(
          `/teams/${input.teamId}/rollover`,
          {
            seasonId: input.seasonId,
            keepRoster: input.keepRoster,
            keepStaff: input.keepStaff,
          }
        ),
      ...opts,
    }),
  }
}
