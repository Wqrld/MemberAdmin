import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type {
  InvoiceDetail,
  InvoiceView,
  Page,
  PayLinkInfo,
  PaymentView,
  SelfMandateView,
  SignMandateInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { useModule } from "@/app/modules"

type Wire<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T

export type MyInvoice = Wire<InvoiceView>
export type MyInvoiceDetail = Wire<InvoiceDetail>
export type MyPayment = Wire<PaymentView>
export type MyMandate = Wire<SelfMandateView>
export type PayInfo = Wire<PayLinkInfo>

export interface OpenCharge {
  id: string
  description: string
  amountCents: number
  paidCents: number
  currency: string
  dueAt: string | null
  invoiceId: string | null
  invoice: { number: string } | null
}

const key = (tenantId: string, ...rest: unknown[]) => [
  ...queryKeys.billing.all(tenantId),
  ...rest,
]

export function useMyInvoices() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: key(tenantId, "invoices", "me"),
    queryFn: ({ signal }) =>
      api.get<Page<MyInvoice>>("/billing/invoices/me", {
        query: { limit: 100 },
        signal,
      }),
    select: (page) => page.items,
  })
}

/** Open charges that no invoice covers (activity fees, one-off charges). */
export function useLooseCharges() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: key(tenantId, "charges", "loose"),
    queryFn: ({ signal }) =>
      api.get<{ items: OpenCharge[] }>("/billing/charges/me", { signal }),
    select: ({ items }) => items.filter((charge) => !charge.invoiceId),
  })
}

export function useMyInvoiceDetail(id: string, enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: key(tenantId, "invoice", id),
    queryFn: ({ signal }) =>
      api.get<MyInvoiceDetail>(`/billing/invoices/${id}`, { signal }),
    enabled,
    staleTime: 60_000,
  })
}

/** Resolves the invoice's public pay link, then hands the browser to it. */
export function usePayInvoice() {
  return useMutation({
    mutationFn: async (id: string) => {
      const detail = await api.get<MyInvoiceDetail>(`/billing/invoices/${id}`)
      if (!detail.payUrl) throw new Error("no_pay_url")
      return detail.payUrl
    },
    onSuccess: (url) => {
      window.location.assign(url)
    },
    onError: toastError,
  })
}

export function usePayCharge() {
  return useMutation({
    mutationFn: (chargeId: string) =>
      api.post<{ checkoutUrl: string }>("/billing/checkout", {
        chargeIds: [chargeId],
        returnPath: "/payments/return",
      }),
    onSuccess: ({ checkoutUrl }) => {
      window.location.assign(checkoutUrl)
    },
    onError: toastError,
  })
}

/** Polls while the latest payment is still pending: settlement arrives by webhook. */
export function useMyPayments(poll: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: key(tenantId, "payments", "me"),
    queryFn: ({ signal }) =>
      api.get<Page<MyPayment>>("/billing/payments/me", {
        query: { limit: 5 },
        signal,
      }),
    select: (page) => page.items,
    refetchInterval: (query) => {
      const items = query.state.data?.items
      const settling =
        !items?.length ||
        items.some(
          (item) => item.status === "PENDING" || item.status === "AUTHORIZED"
        )
      return poll && settling ? 2500 : false
    },
  })
}

export function useMyMandate() {
  const { tenantId } = useTenant()
  const enabled = useModule("sepa")
  return useQuery({
    enabled,
    queryKey: key(tenantId, "mandate", "me"),
    queryFn: ({ signal }) =>
      api.get<MyMandate>("/members/me/mandate", { signal }),
  })
}

export function useSignMandate() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: SignMandateInput) =>
      api.post("/members/me/mandate", input),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.billing.all(tenantId),
      }),
  })
}

export function useRevokeMyMandate() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete("/members/me/mandate"),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.billing.all(tenantId),
      }),
    onError: toastError,
  })
}

/** Public, no session: the token is the capability. */
export function usePayInfo(token: string, poll: boolean) {
  return useQuery({
    queryKey: ["pay", token],
    queryFn: ({ signal }) =>
      api.get<PayInfo>(`/pay/${token}/info`, { signal, intercept: false }),
    retry: false,
    refetchInterval: (query) =>
      poll && query.state.data?.status !== "PAID" ? 3000 : false,
  })
}
