/**
 * Plain, markdown-ish bodies for the quick bulk email from the member register
 * (campaigns themselves use the rich editor). Blank lines split
 * paragraphs, single newlines become line breaks, `**bold**`, `_italic_` and
 * `[text](https://…)` work, and `{{placeholders}}` pass through untouched.
 * The typed source is kept as the plain-text alternative.
 */
const escapeHtml = (value: string) =>
  value.replace(/[&<>"]/g, (char) =>
    char === "&"
      ? "&amp;"
      : char === "<"
        ? "&lt;"
        : char === ">"
          ? "&gt;"
          : "&quot;"
  )

function inline(line: string): string {
  return escapeHtml(line)
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_match, text: string, url: string) => `<a href="${url}">${text}</a>`
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?]|$)/g, "$1<em>$2</em>")
}

export function textToHtml(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((block) => `<p>${block.split("\n").map(inline).join("<br>")}</p>`)
    .join("\n")
}

export function statusVariant(
  status: string
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "SENT":
    case "DELIVERED":
      return "default"
    case "SENDING":
    case "SCHEDULED":
    case "QUEUED":
      return "secondary"
    case "FAILED":
    case "BOUNCED":
    case "COMPLAINED":
      return "destructive"
    default:
      return "outline"
  }
}

/** `datetime-local` value (local time) from an ISO string. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Insert `token` into an input/textarea at the caret and return the new value. */
export function insertAtCaret(
  element: HTMLInputElement | HTMLTextAreaElement | null,
  current: string,
  token: string
): { value: string; caret: number } {
  const start = element?.selectionStart ?? current.length
  const end = element?.selectionEnd ?? current.length
  return {
    value: current.slice(0, start) + token + current.slice(end),
    caret: start + token.length,
  }
}

/** 1.2 MB style sizes for attachment lists. */
export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
