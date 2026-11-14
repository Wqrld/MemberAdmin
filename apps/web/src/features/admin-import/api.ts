import {
  useMutation,
  useQuery,
  useQueryClient,
  useInfiniteQuery,
} from "@tanstack/react-query"
import {
  apiErrorSchema,
  type ImportJobView,
  type ImportMapping,
  type ImportOptions,
  type ImportPreset,
  type ImportPresetInfo,
  type Page,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ApiError, api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"

const root = (tenantId: string) => ["t", tenantId, "imports"] as const

export function useImportCatalog() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...root(tenantId), "catalog"],
    queryFn: ({ signal }) =>
      api.get<{ presets: ImportPresetInfo[] }>("/imports/catalog", { signal }),
    select: (data) => data.presets,
    staleTime: 5 * 60_000,
  })
}

export function useImportList() {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: [...root(tenantId), "list"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<ImportJobView>>("/imports", {
        query: { limit: 10, cursor: pageParam },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

/** One job; polls every 1.5s while the server is still working on it. */
export function useImportJob(id: string | undefined) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...root(tenantId), "job", id],
    queryFn: ({ signal }) =>
      api.get<ImportJobView>(`/imports/${id}`, { signal }),
    enabled: !!id,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === "QUEUED" || status === "RUNNING" ? 1500 : false
    },
  })
}

/** Raw upload: the file bytes are the body, metadata rides on the query string. */
async function uploadFile(input: {
  file: File
  preset: ImportPreset
  sheet?: string
}): Promise<ImportJobView> {
  const params = new URLSearchParams({
    filename: input.file.name,
    preset: input.preset,
  })
  if (input.sheet) params.set("sheet", input.sheet)
  let response: Response
  try {
    response = await fetch(`/api/imports?${params}`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": input.file.type || "application/octet-stream",
      },
      body: input.file,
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
    throw new ApiError({
      status: response.status,
      code: parsed.success ? parsed.data.error.code : "unknown_error",
      message: parsed.success ? parsed.data.error.message : response.statusText,
      details: parsed.success ? parsed.data.error.details : undefined,
    })
  }
  return (await response.json()) as ImportJobView
}

export function useImportMutations() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const setJob = (job: ImportJobView) => {
    queryClient.setQueryData([...root(tenantId), "job", job.id], job)
    void queryClient.invalidateQueries({
      queryKey: [...root(tenantId), "list"],
    })
  }
  return {
    upload: useMutation({ mutationFn: uploadFile, onSuccess: setJob }),
    check: useMutation({
      mutationFn: async (input: {
        id: string
        mapping: ImportMapping
        options: ImportOptions
      }) => {
        await api.put(`/imports/${input.id}/mapping`, {
          mapping: input.mapping,
          options: input.options,
        })
        return api.post<ImportJobView>(`/imports/${input.id}/dry-run`)
      },
      onSuccess: setJob,
    }),
    commit: useMutation({
      mutationFn: (input: { id: string; skipInvalidRows: boolean }) =>
        api.post<ImportJobView>(`/imports/${input.id}/commit`, {
          skipInvalidRows: input.skipInvalidRows,
        }),
      onSuccess: setJob,
      onError: toastError,
    }),
  }
}
