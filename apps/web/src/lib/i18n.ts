/**
 * i18n scaffold: English by default, Dutch first-class.
 *
 * Strings live in namespaces — `common` and `nav` for the shell under
 * `src/locales/<lang>/`, one per feature under `src/features/<f>/locales/`.
 * Feature namespaces are code-split JSON loaded on demand by the route that
 * needs them (`loadNamespaces`), so the member bundle never carries admin text.
 *
 * Server strings (contract messages, `AppError` messages, emails) are English
 * only; `ApiError` codes are mapped client-side in `common:errors.*`.
 */
import i18n, { type BackendModule } from "i18next"
import { initReactI18next } from "react-i18next"
import { z } from "zod"

export const LANGUAGES = ["en", "nl"] as const
export type Language = (typeof LANGUAGES)[number]

const STORAGE_KEY = "ma:language"

/** Shell namespaces are tiny and needed on first paint, so they load eagerly. */
export const CORE_NAMESPACES = ["common", "nav"]

const loaders = import.meta.glob<{ default: Record<string, unknown> }>([
  "../locales/*/*.json",
  "../features/*/locales/*.json",
])

/** Index loaders by `<lang>/<namespace>` regardless of which directory shape they come from. */
const loaderByKey = new Map<
  string,
  () => Promise<{ default: Record<string, unknown> }>
>()
for (const [path, load] of Object.entries(loaders)) {
  const shell = /locales\/([a-z]{2})\/([^/]+)\.json$/.exec(path)
  const feature = /features\/([^/]+)\/locales\/([a-z]{2})\.json$/.exec(path)
  if (shell) loaderByKey.set(`${shell[1]}/${shell[2]}`, load)
  else if (feature) loaderByKey.set(`${feature[2]}/${feature[1]}`, load)
}

const backend: BackendModule = {
  type: "backend",
  init: () => undefined,
  read(language, namespace, callback) {
    const load = loaderByKey.get(`${language}/${namespace}`)
    if (!load) return callback(null, {})
    load().then(
      (module) => callback(null, module.default),
      (error: unknown) => callback(error as Error, null)
    )
  },
}

/** `nl-NL`, `nl_BE`, `NL` → `nl`; anything we do not ship → undefined. */
export function toSupported(
  candidate: string | null | undefined
): Language | undefined {
  const base = candidate?.toLowerCase().split(/[-_]/)[0]
  return LANGUAGES.find((language) => language === base)
}

function readExplicit(): Language | undefined {
  try {
    return toSupported(localStorage.getItem(STORAGE_KEY))
  } catch {
    return undefined
  }
}

/** Whether the visitor ever picked a language themselves — that always wins. */
export function hasExplicitLanguage(): boolean {
  return readExplicit() !== undefined
}

/**
 * Resolution order, first match wins:
 * explicit choice → signed-in member's locale → association locale →
 * browser language → English.
 */
export function resolveLanguage(inputs: {
  memberLocale?: string | null | undefined
  tenantLocale?: string | null | undefined
}): Language {
  return (
    readExplicit() ??
    toSupported(inputs.memberLocale) ??
    toSupported(inputs.tenantLocale) ??
    toSupported(navigator.language) ??
    "en"
  )
}

export async function setLanguage(
  language: Language,
  options: { remember: boolean }
) {
  if (options.remember) {
    try {
      localStorage.setItem(STORAGE_KEY, language)
    } catch {
      // Private mode: the choice just lasts for this page.
    }
  }
  await i18n.changeLanguage(language)
}

export function loadNamespaces(namespaces: string[]): Promise<unknown> {
  return i18n.loadNamespaces(namespaces)
}

/** BCP 47 tag for `Intl`, which wants a region to pick sensible defaults. */
export function intlLocale(): string {
  return i18n.language === "nl" ? "nl-NL" : "en-GB"
}

/** Messages written into contract schemas, mapped to common:validation keys. */
const CONTRACT_MESSAGE_KEYS: Record<string, string> = {
  "Not a valid IBAN": "iban",
  "Use at least 12 characters": "password12",
  "Not a valid SEPA creditor identifier (incassant-ID)": "creditorId",
  "Lowercase letters, digits, dash or underscore": "slug",
  "Lowercase snake_case": "snakeCase",
  "Use UPPER_SNAKE_CASE, e.g. NEWSLETTER": "upperSnake",
}

/** Translates the few English messages that contracts carry; others pass through. */
export function localizeValidationMessage(message: string): string {
  const key = CONTRACT_MESSAGE_KEYS[message]
  return key
    ? i18n.t(`common:validation.${key}`, { defaultValue: message })
    : message
}

/**
 * Localises zod's built-in issues. Messages written into a contract schema
 * (`.min(12, "Use at least 12 characters")`) take precedence over this map and
 * stay English until the contracts carry message keys.
 */
function installZodErrorMap(): void {
  z.setErrorMap((issue, ctx) => {
    const t = i18n.t.bind(i18n)
    switch (issue.code) {
      case z.ZodIssueCode.invalid_type:
        if (issue.received === "undefined" || issue.received === "null") {
          return { message: t("common:validation.required") }
        }
        return { message: t("common:validation.invalid") }
      case z.ZodIssueCode.invalid_string:
        if (issue.validation === "email")
          return { message: t("common:validation.email") }
        return { message: t("common:validation.invalid") }
      case z.ZodIssueCode.too_small:
        if (issue.type === "string" && Number(issue.minimum) <= 1) {
          return { message: t("common:validation.required") }
        }
        return {
          message: t("common:validation.tooSmall", {
            count: Number(issue.minimum),
          }),
        }
      case z.ZodIssueCode.too_big:
        return {
          message: t("common:validation.tooBig", {
            count: Number(issue.maximum),
          }),
        }
      default:
        return { message: ctx.defaultError }
    }
  })
}

export async function initI18n(): Promise<void> {
  await i18n
    .use(backend)
    .use(initReactI18next)
    .init({
      lng: resolveLanguage({}),
      fallbackLng: "en",
      supportedLngs: [...LANGUAGES],
      ns: CORE_NAMESPACES,
      defaultNS: "common",
      interpolation: { escapeValue: false },
      // Namespaces are loaded by routes before they render; never suspend.
      react: { useSuspense: false },
    })
  installZodErrorMap()
  document.documentElement.lang = i18n.language
  i18n.on("languageChanged", (language) => {
    document.documentElement.lang = language
  })
}

export { i18n }
