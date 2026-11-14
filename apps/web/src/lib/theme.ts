/**
 * Per-association theming.
 *
 * `GET /api/tenant/bootstrap` hands us three hex colours. Everything the UI
 * needs — hover states, rings, sidebar surfaces, readable foregrounds, and a
 * dark mode — is derived from them here, so no component ever knows a brand
 * colour exists. Tokens are written as a stylesheet rather than inline styles
 * because the dark variant lives under `.dark`, which an inline style cannot
 * express.
 */
import { clampChroma, formatCss, oklch, wcagContrast, type Oklch } from "culori"

export interface Branding {
  primaryColor: string
  secondaryColor: string
  accentColor: string
}

const STYLE_ELEMENT_ID = "brand-theme"

/** Near-black rather than pure black: pure black on a saturated hue reads as a hole. */
const DARK_INK = "oklch(0.18 0.01 0)"
const LIGHT_INK = "oklch(0.99 0 0)"

function parse(hex: string, fallbackHue: number): Oklch {
  const parsed = oklch(hex)
  if (!parsed) return { mode: "oklch", l: 0.55, c: 0.15, h: fallbackHue }
  return { ...parsed, h: parsed.h ?? fallbackHue }
}

/** Rebuild a colour at a given lightness/chroma, kept inside the sRGB gamut. */
function tone(base: Oklch, l: number, c: number): string {
  return formatCss(
    clampChroma({ mode: "oklch", l, c, h: base.h ?? 0 }, "oklch")
  )
}

/** WCAG AA for body-sized text sitting on a brand surface. */
const TEXT_CONTRAST = 4.5
/** WCAG AA for non-text: focus rings, chart series, rules. */
const GRAPHIC_CONTRAST = 3

/** The better of the two inks — how readable this surface can possibly be. */
function bestInkContrast(surface: string): number {
  return Math.max(
    wcagContrast(surface, LIGHT_INK),
    wcagContrast(surface, DARK_INK)
  )
}

/**
 * Walks a colour's lightness in 1% steps until `ok` accepts it, then returns
 * it. Chroma is re-clamped at every step, so the hue survives even where the
 * sRGB gamut narrows.
 */
function walk(
  base: Oklch,
  chroma: number,
  from: number,
  direction: 1 | -1,
  ok: (candidate: string) => boolean
): string {
  const limit = direction === 1 ? 0.97 : 0.2
  let candidate = tone(base, from, chroma)

  for (
    let l = from;
    direction === 1 ? l <= limit : l >= limit;
    l += direction * 0.01
  ) {
    candidate = tone(base, l, chroma)
    if (ok(candidate)) return candidate
  }

  return candidate
}

/**
 * A brand colour as a filled surface — buttons, the sidebar's active item, the
 * logo tile.
 *
 * The brand's own lightness is kept whenever *either* ink is readable on it,
 * because `readableInk` picks between them rather than assuming white. SNT's
 * #fed100 carries near-black text at 12.9:1 and stays the yellow the
 * association actually uses; forcing it into a mid-lightness band instead
 * turns it into mustard. Only colours where neither ink works get moved, and
 * then only outward — a light colour gets lighter, a dark one darker — which
 * is the direction that keeps it recognisable.
 */
function solidSurface(base: Oklch, chromaCap: number, floor = 0): string {
  const chroma = Math.min(base.c, chromaCap)
  const start = Math.max(base.l, floor)
  if (bestInkContrast(tone(base, start, chroma)) >= TEXT_CONTRAST) {
    return tone(base, start, chroma)
  }

  return walk(base, chroma, start, start >= 0.6 ? 1 : -1, (candidate) => {
    return bestInkContrast(candidate) >= TEXT_CONTRAST
  })
}

/**
 * The brand colour used as ink rather than as a fill: brand-coloured text, the
 * focus ring, chart series — anything that has to be seen *against* the page.
 *
 * A brand colour that reads on the page is used as-is, so Aurora's blue text
 * stays blue. One that doesn't hands over to the secondary colour instead of
 * being darkened into range, because darkening changes what the colour *is*:
 * SNT's #fed100 walked down to 3:1 is a gold they don't use anywhere. Their
 * palette is yellow for fills and #4e4e4e grey for text, and every association
 * that picks a light primary has made the same choice — the second colour is
 * the one they write in.
 */
function brandInk(
  base: Oklch,
  chromaCap: number,
  fallback: Oklch,
  page: string,
  dark: boolean
): string {
  const own = tone(base, base.l, Math.min(base.c, chromaCap))
  if (wcagContrast(own, page) >= GRAPHIC_CONTRAST) return own

  const chroma = Math.min(fallback.c, chromaCap)
  const ok = (candidate: string) =>
    wcagContrast(candidate, page) >= TEXT_CONTRAST
  const start = tone(fallback, fallback.l, chroma)
  if (ok(start)) return start

  return walk(fallback, chroma, fallback.l, dark ? 1 : -1, ok)
}

/**
 * White or near-black, whichever is actually readable on `background`.
 * Computed rather than assumed: an association will pick a yellow, and a
 * hard-coded white foreground would make every primary button unreadable.
 */
function readableInk(background: string): string {
  const onDark = wcagContrast(background, LIGHT_INK)
  const onLight = wcagContrast(background, DARK_INK)
  return onDark >= onLight ? LIGHT_INK : DARK_INK
}

/** Contrast of a brand colour against the page, for the branding editor's warning. */
export function contrastAgainstSurface(hex: string, dark = false): number {
  return wcagContrast(hex, dark ? "oklch(0.145 0 0)" : "oklch(1 0 0)")
}

function tokens(branding: Branding, dark: boolean): Record<string, string> {
  const primary = parse(branding.primaryColor, 250)
  const secondary = parse(branding.secondaryColor, 250)
  const accent = parse(branding.accentColor, 70)

  // In dark mode a very dark brand colour would vanish into the page, so it
  // gets a lightness floor; in light mode the brand's own lightness stands.
  const floor = dark ? 0.6 : 0
  const primarySurface = solidSurface(primary, 0.19, floor)
  const accentSurface = solidSurface(accent, 0.17, floor)

  const neutral = dark
    ? {
        background: tone(secondary, 0.16, 0.012),
        card: tone(secondary, 0.2, 0.014),
        muted: tone(secondary, 0.26, 0.016),
        mutedInk: tone(secondary, 0.72, 0.02),
        border: "oklch(1 0 0 / 12%)",
        ink: tone(secondary, 0.97, 0.004),
        sidebar: tone(secondary, 0.18, 0.016),
      }
    : {
        background: "oklch(1 0 0)",
        card: "oklch(1 0 0)",
        muted: tone(secondary, 0.97, 0.008),
        mutedInk: tone(secondary, 0.52, 0.02),
        border: tone(secondary, 0.92, 0.008),
        ink: tone(secondary, 0.2, 0.02),
        sidebar: tone(secondary, 0.985, 0.006),
      }

  // Ink has to read *against* the page — a different requirement from carrying
  // text, and for a light brand colour a much stronger one.
  const primaryInk = brandInk(
    primary,
    0.19,
    secondary,
    neutral.background,
    dark
  )
  const accentInk = brandInk(accent, 0.17, secondary, neutral.background, dark)

  return {
    "--background": neutral.background,
    "--foreground": neutral.ink,
    "--card": neutral.card,
    "--card-foreground": neutral.ink,
    "--popover": neutral.card,
    "--popover-foreground": neutral.ink,

    "--primary": primarySurface,
    "--primary-foreground": readableInk(primarySurface),
    "--secondary": neutral.muted,
    "--secondary-foreground": neutral.ink,
    "--muted": neutral.muted,
    "--muted-foreground": neutral.mutedInk,
    "--accent": dark ? tone(primary, 0.28, 0.04) : tone(primary, 0.96, 0.03),
    "--accent-foreground": neutral.ink,

    "--border": neutral.border,
    "--input": dark ? "oklch(1 0 0 / 16%)" : neutral.border,
    "--ring": primaryInk,

    "--chart-1": primaryInk,
    "--chart-2": accentInk,
    "--chart-3": tone(primary, dark ? 0.55 : 0.72, 0.12),
    "--chart-4": tone(accent, dark ? 0.5 : 0.8, 0.1),
    "--chart-5": tone(secondary, dark ? 0.45 : 0.62, 0.06),

    "--sidebar": neutral.sidebar,
    "--sidebar-foreground": neutral.ink,
    "--sidebar-primary": primarySurface,
    "--sidebar-primary-foreground": readableInk(primarySurface),
    "--sidebar-accent": dark
      ? tone(primary, 0.28, 0.04)
      : tone(primary, 0.95, 0.035),
    "--sidebar-accent-foreground": neutral.ink,
    "--sidebar-border": neutral.border,
    "--sidebar-ring": primaryInk,

    // Not shadcn tokens — ours, for the places that use a brand colour directly
    // rather than through a component. The two are not interchangeable:
    //
    //   --brand-solid  a fill with ink on top of it: the logo tile, a button.
    //                  Guaranteed readable *under* text.
    //   --brand-ink    the brand written *on* the page: brand-coloured text,
    //                  markers. Guaranteed 3:1 on the background, and falls
    //                  back to the secondary colour rather than darkening the
    //                  primary into a shade the association never uses.
    //
    // For a dark brand colour these are the same value. For a light one they
    // are not, and using --brand-solid as text makes it invisible.
    "--brand-solid": primarySurface,
    "--brand-accent": accentSurface,
    "--brand-ink": primaryInk,
  }
}

function block(selector: string, entries: Record<string, string>): string {
  const body = Object.entries(entries)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join("\n")
  return `${selector} {\n${body}\n}`
}

/**
 * Applies an association's branding to the document. Called once bootstrap
 * resolves, and again whenever the branding editor changes a colour.
 */
export function applyBranding(branding: Branding): void {
  const css = [
    block(":root", tokens(branding, false)),
    // Dark mode is disabled for now — see theme-provider.tsx.
    // block(".dark", tokens(branding, true)),
  ].join("\n\n")

  let style = document.getElementById(STYLE_ELEMENT_ID)
  if (!style) {
    style = document.createElement("style")
    style.id = STYLE_ELEMENT_ID
    document.head.append(style)
  }
  style.textContent = css
}

/**
 * The token set as an inline style, to preview a palette inside one container
 * (the branding editor's mock landing page) without touching the real page.
 */
export function brandingStyle(branding: Branding): Record<string, string> {
  return tokens(branding, false)
}
