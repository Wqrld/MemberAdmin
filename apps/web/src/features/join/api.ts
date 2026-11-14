import { useMutation, useQuery } from "@tanstack/react-query"
import type {
  PublicSignupForm,
  SignupPaymentInfo,
} from "@memberadmin/contracts"
import { api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"

/** What `POST /api/members/signup` answers. */
export interface SignupResult {
  memberId: string
  status: "ACTIVE" | "PENDING_APPROVAL"
  paymentRequested: boolean
  mandateRequested: boolean
  /** Mollie checkout to continue to (iDEAL on the form); null when nothing is due now. */
  checkoutUrl: string | null
  /** Lets `/join/submitted` read and retry that payment. */
  payToken: string | null
}

export function usePublicSignupForm(slug: string) {
  return useQuery({
    queryKey: queryKeys.signupForms.public(slug),
    queryFn: ({ signal }) =>
      api.get<PublicSignupForm>(`/signup-forms/${encodeURIComponent(slug)}`, {
        signal,
        intercept: false,
      }),
    retry: false,
  })
}

export function useSignup() {
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.post<SignupResult>("/members/signup", body, { intercept: false }),
  })
}

/** One row of `GET /api/signup-forms/public`. */
export interface PublicSignupFormSummary {
  slug: string
  title: string
  introText: string | null
  tier: {
    name: string
    priceCents: number
    currency: string
    billingInterval: string
  } | null
}

/** Active forms the association offers; `/join` goes straight to a single one. */
export function usePublicSignupForms() {
  return useQuery({
    queryKey: ["signup-forms", "public-list"] as const,
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: PublicSignupFormSummary[] }>(
          "/signup-forms/public",
          {
            signal,
            intercept: false,
          }
        )
      ).items,
    retry: false,
  })
}

/** Wire form of `GET /api/signup-payment/:token`. */
export type SignupPayment = SignupPaymentInfo

/** The applicant's iDEAL payment; polls while it is still settling. */
export function useSignupPayment(token: string | undefined, poll: boolean) {
  return useQuery({
    queryKey: ["signup-payment", token] as const,
    queryFn: ({ signal }) =>
      api.get<SignupPayment>(`/signup-payment/${encodeURIComponent(token!)}`, {
        signal,
        intercept: false,
      }),
    enabled: !!token,
    retry: false,
    refetchInterval: (query) =>
      poll && query.state.data?.status === "PENDING" ? 2000 : false,
  })
}

export function useRetrySignupPayment(token: string) {
  return useMutation({
    mutationFn: () =>
      api.post<
        | { status: "checkout"; checkoutUrl: string }
        | { status: "paid" | "closed" }
      >(`/signup-payment/${encodeURIComponent(token)}/retry`, undefined, {
        intercept: false,
      }),
  })
}
