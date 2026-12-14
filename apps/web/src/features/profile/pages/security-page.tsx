import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import QRCode from "qrcode"
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Laptop,
  LogOut,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  setPasswordSchema,
  type SessionView,
  type TotpEnrollment,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  ANONYMOUS,
  clearSessionCache,
  setSession,
} from "@/features/auth/session"
import { errorMessage } from "@/lib/errors"
import { intlLocale } from "@/lib/i18n"
import {
  useChangePassword,
  useMfa,
  useOwnSessions,
  useSessionActions,
} from "../api"

export function SecurityPage() {
  const { t } = useTranslation("profile")
  const { features } = useTenant()
  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("security.title")}
        description={t("security.description")}
      />
      {features.passwordLogin ? <PasswordCard /> : null}
      <MfaCard />
      <SessionsCard />
    </div>
  )
}

/** After the API revokes every session, this device is signed out too. */
function useSignedOutRedirect() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return async () => {
    setSession(queryClient, tenantId, ANONYMOUS)
    clearSessionCache(queryClient)
    await navigate({ to: "/login", search: {} })
  }
}

// --- Password ---------------------------------------------------------------------

function PasswordCard() {
  const { t } = useTranslation("profile")
  const change = useChangePassword()
  const [current, setCurrent] = React.useState("")
  const [next, setNext] = React.useState("")
  const [confirm, setConfirm] = React.useState("")
  const [error, setError] = React.useState<string>()

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const parsed = setPasswordSchema.safeParse({ newPassword: next })
    if (!parsed.success) return setError(t("security.password.tooShort"))
    if (next !== confirm) return setError(t("security.password.mismatch"))
    setError(undefined)
    change.mutate(
      { newPassword: next, ...(current ? { currentPassword: current } : {}) },
      {
        onSuccess: () => {
          toast.success(t("security.password.done"))
          setCurrent("")
          setNext("")
          setConfirm("")
        },
        onError: (e) => setError(errorMessage(e)),
      }
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("security.password.title")}</CardTitle>
        <CardDescription>{t("security.password.body")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <Alert>
            <LogOut />
            <AlertTitle>{t("security.password.warnTitle")}</AlertTitle>
            <AlertDescription>
              {t("security.password.warnBody")}
            </AlertDescription>
          </Alert>
          <Field>
            <FieldLabel htmlFor="pw-current">
              {t("security.password.current")}
            </FieldLabel>
            <Input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
            <FieldDescription>
              {t("security.password.currentHint")}
            </FieldDescription>
          </Field>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="pw-new">
              {t("security.password.new")}
            </FieldLabel>
            <Input
              id="pw-new"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
            <FieldDescription>{t("security.password.hint")}</FieldDescription>
          </Field>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="pw-confirm">
              {t("security.password.confirm")}
            </FieldLabel>
            <Input
              id="pw-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <FieldError>{error}</FieldError>
          </Field>
          <div>
            <Button type="submit" disabled={change.isPending}>
              {change.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <KeyRound data-icon="inline-start" />
              )}
              {t("security.password.save")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

// --- Two-step verification ------------------------------------------------------------

function MfaCard() {
  const { t } = useTranslation("profile")
  const { user } = useSession()
  const mfa = useMfa()
  const [enrollment, setEnrollment] = React.useState<TotpEnrollment | null>(
    null
  )
  const [codes, setCodes] = React.useState<string[] | null>(null)
  const [disabling, setDisabling] = React.useState(false)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {t("security.mfa.title")}
          <Badge variant={user.mfaEnabled ? "default" : "outline"}>
            {t(user.mfaEnabled ? "security.mfa.on" : "security.mfa.off")}
          </Badge>
        </CardTitle>
        <CardDescription>{t("security.mfa.body")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {user.mfaEnabled ? (
          <div>
            <Button variant="outline" onClick={() => setDisabling(true)}>
              <ShieldOff data-icon="inline-start" />
              {t("security.mfa.disable")}
            </Button>
          </div>
        ) : (
          <div>
            <Button
              disabled={mfa.enroll.isPending}
              onClick={() =>
                mfa.enroll.mutate(undefined, {
                  onSuccess: setEnrollment,
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              {mfa.enroll.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ShieldCheck data-icon="inline-start" />
              )}
              {t("security.mfa.enable")}
            </Button>
          </div>
        )}
      </CardContent>
      {enrollment ? (
        <EnrollDialog
          enrollment={enrollment}
          onCancel={() => setEnrollment(null)}
          onConfirmed={() => {
            setCodes(enrollment.recoveryCodes)
            setEnrollment(null)
          }}
        />
      ) : null}
      {codes ? (
        <RecoveryCodesDialog codes={codes} onClose={() => setCodes(null)} />
      ) : null}
      <DisableMfaDialog open={disabling} onOpenChange={setDisabling} />
    </Card>
  )
}

/** Turning two-step verification off asks for a current code (or a recovery code). */
function DisableMfaDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("profile")
  const mfa = useMfa()
  const [code, setCode] = React.useState("")
  const [error, setError] = React.useState<string>()

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(undefined)
    mfa.disable.mutate(code.trim(), {
      onSuccess: () => {
        toast.success(t("security.mfa.disabled"))
        setCode("")
        onOpenChange(false)
      },
      onError: (e) => setError(errorMessage(e)),
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) {
          setCode("")
          setError(undefined)
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t("security.mfa.disableTitle")}</DialogTitle>
            <DialogDescription>
              {t("security.mfa.disableBody")}
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="mfa-disable-code">
              {t("security.mfa.disableCode")}
            </FieldLabel>
            <Input
              id="mfa-disable-code"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <FieldDescription>
              {t("security.mfa.disableCodeHint")}
            </FieldDescription>
            <FieldError>{error}</FieldError>
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={code.trim().length < 6 || mfa.disable.isPending}
            >
              {mfa.disable.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              {t("security.mfa.disable")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function QrImage({ value, alt }: { value: string; alt: string }) {
  const qr = useQuery({
    queryKey: ["qr", value] as const,
    queryFn: () =>
      QRCode.toDataURL(value, {
        margin: 1,
        width: 224,
        errorCorrectionLevel: "M",
      }),
    // The secret is in this image: never keep it in the cache.
    gcTime: 0,
    staleTime: Infinity,
  })
  return qr.data ? (
    <img
      src={qr.data}
      alt={alt}
      width={224}
      height={224}
      className="rounded-lg border bg-white"
    />
  ) : (
    <Skeleton className="size-56" aria-busy />
  )
}

function EnrollDialog({
  enrollment,
  onCancel,
  onConfirmed,
}: {
  enrollment: TotpEnrollment
  onCancel: () => void
  onConfirmed: () => void
}) {
  const { t } = useTranslation("profile")
  const mfa = useMfa()
  const [code, setCode] = React.useState("")
  const [error, setError] = React.useState<string>()

  function submit(value: string) {
    if (value.length !== 6) return
    setError(undefined)
    mfa.confirm.mutate(
      { mfaId: enrollment.mfaId, code: value },
      {
        onSuccess: onConfirmed,
        onError: (e) => {
          setCode("")
          setError(errorMessage(e))
        },
      }
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("security.mfa.setupTitle")}</DialogTitle>
          <DialogDescription>{t("security.mfa.setupBody")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          <QrImage
            value={enrollment.otpauthUrl}
            alt={t("security.mfa.qrAlt")}
          />
          <div className="w-full text-center">
            <p className="text-xs text-muted-foreground">
              {t("security.mfa.manual")}
            </p>
            <code className="mt-1 block text-sm tracking-wider break-all select-all">
              {enrollment.secret.replace(/(.{4})/g, "$1 ").trim()}
            </code>
          </div>
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm font-medium">{t("security.mfa.enterCode")}</p>
            <InputOTP
              maxLength={6}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={setCode}
              onComplete={submit}
              disabled={mfa.confirm.isPending}
              aria-label={t("security.mfa.enterCode")}
            >
              <InputOTPGroup>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <InputOTPSlot
                    key={index}
                    index={index}
                    className="size-10 text-base"
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={code.length !== 6 || mfa.confirm.isPending}
            onClick={() => submit(code)}
          >
            {mfa.confirm.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : null}
            {t("security.mfa.activate")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RecoveryCodesDialog({
  codes,
  onClose,
}: {
  codes: string[]
  onClose: () => void
}) {
  const { t } = useTranslation("profile")
  const [saved, setSaved] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const text = codes.join("\n")

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(t("calendar.copyFailed"))
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([text + "\n"], { type: "text/plain" })
    )
    const link = document.createElement("a")
    link.href = url
    link.download = "recovery-codes.txt"
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("security.mfa.codesTitle")}</DialogTitle>
          <DialogDescription>{t("security.mfa.codesBody")}</DialogDescription>
        </DialogHeader>
        <ul className="grid grid-cols-2 gap-2 rounded-lg border p-3 font-mono text-sm">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            {copied ? (
              <Check data-icon="inline-start" />
            ) : (
              <Copy data-icon="inline-start" />
            )}
            {t(copied ? "calendar.copied" : "calendar.copy")}
          </Button>
          <Button variant="outline" size="sm" onClick={download}>
            <Download data-icon="inline-start" />
            {t("security.mfa.download")}
          </Button>
        </div>
        <Field orientation="horizontal">
          <Checkbox
            id="codes-saved"
            checked={saved}
            onCheckedChange={(c) => setSaved(c === true)}
          />
          <FieldLabel htmlFor="codes-saved" className="font-normal">
            {t("security.mfa.codesSaved")}
          </FieldLabel>
        </Field>
        <DialogFooter>
          <Button disabled={!saved} onClick={onClose}>
            {t("security.mfa.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Sessions -----------------------------------------------------------------------

/** A readable "Chrome on Linux" from the raw user agent; falls back to the raw string. */
function describeAgent(agent: string | null): {
  name: string
  mobile: boolean
} {
  if (!agent) return { name: "?", mobile: false }
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /OPR\//.test(agent)
      ? "Opera"
      : /Firefox\//.test(agent)
        ? "Firefox"
        : /Chrome\//.test(agent)
          ? "Chrome"
          : /Safari\//.test(agent)
            ? "Safari"
            : undefined
  const os = /Windows/.test(agent)
    ? "Windows"
    : /Android/.test(agent)
      ? "Android"
      : /iPhone|iPad/.test(agent)
        ? "iOS"
        : /Mac OS X/.test(agent)
          ? "macOS"
          : /Linux/.test(agent)
            ? "Linux"
            : undefined
  const mobile = /Mobile|Android|iPhone/.test(agent)
  return {
    name:
      browser && os
        ? `${browser} · ${os}`
        : (browser ?? os ?? agent.slice(0, 40)),
    mobile,
  }
}

function ago(iso: string): string {
  const seconds = Math.round(
    (new Date(iso).getTime() - new Date().getTime()) / 1000
  )
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" })
  const abs = Math.abs(seconds)
  if (abs < 60) return rtf.format(0, "second")
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute")
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour")
  return rtf.format(Math.round(seconds / 86400), "day")
}

function SessionsCard() {
  const { t } = useTranslation("profile")
  const sessions = useOwnSessions()
  const { revoke, revokeOthers } = useSessionActions()
  const signedOut = useSignedOutRedirect()
  const [target, setTarget] = React.useState<SessionView | null>(null)
  const [others, setOthers] = React.useState(false)
  const otherCount =
    sessions.data?.filter((session) => !session.current).length ?? 0

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("security.sessions.title")}</CardTitle>
        <CardDescription>{t("security.sessions.body")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {sessions.isError ? (
          <ErrorState
            error={sessions.error}
            onRetry={() => void sessions.refetch()}
          />
        ) : !sessions.data ? (
          <Skeleton className="h-24 w-full" aria-busy />
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {sessions.data.map((session) => {
                const agent = describeAgent(session.userAgent)
                const Icon = agent.mobile ? Smartphone : Laptop
                return (
                  <li
                    key={session.id}
                    className="flex items-center gap-3 rounded-lg border p-3"
                  >
                    <Icon
                      className="size-5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        {agent.name}
                        {session.current ? (
                          <Badge>{t("security.sessions.current")}</Badge>
                        ) : null}
                        {!session.mfaSatisfied ? (
                          <Badge variant="outline">
                            {t("security.sessions.halfOpen")}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="text-muted-foreground">
                        {t("security.sessions.active", {
                          when: ago(session.lastActiveAt),
                        })}
                        {session.ipAddress ? ` · ${session.ipAddress}` : ""}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setTarget(session)}
                    >
                      {t(
                        session.current
                          ? "security.sessions.signOut"
                          : "security.sessions.revoke"
                      )}
                    </Button>
                  </li>
                )
              })}
            </ul>
            {otherCount > 0 ? (
              <div>
                <Button variant="outline" onClick={() => setOthers(true)}>
                  <LogOut data-icon="inline-start" />
                  {t("security.sessions.revokeOthers")}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={t(
          target?.current
            ? "security.sessions.signOutTitle"
            : "security.sessions.revokeTitle"
        )}
        description={t(
          target?.current
            ? "security.sessions.signOutBody"
            : "security.sessions.revokeBody"
        )}
        confirmLabel={t(
          target?.current
            ? "security.sessions.signOut"
            : "security.sessions.revoke"
        )}
        pending={revoke.isPending}
        onConfirm={() =>
          target &&
          revoke.mutate(target.id, {
            onSuccess: async () => {
              const wasCurrent = target.current
              setTarget(null)
              if (wasCurrent) await signedOut()
              else toast.success(t("security.sessions.revoked"))
            },
          })
        }
      />
      <ConfirmDialog
        open={others}
        onOpenChange={setOthers}
        title={t("security.sessions.revokeOthersTitle")}
        description={t("security.sessions.revokeOthersBody", {
          count: otherCount,
        })}
        confirmLabel={t("security.sessions.revokeOthers")}
        pending={revokeOthers.isPending}
        onConfirm={() =>
          revokeOthers.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("security.sessions.revoked"))
              setOthers(false)
            },
          })
        }
      />
    </Card>
  )
}
