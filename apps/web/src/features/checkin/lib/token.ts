/** The token at the end of a ticket URL (`<origin>/ticket/<token>`), or null. */
export function tokenFromTicketUrl(url: string): string | null {
  const match = /\/ticket\/([A-Za-z0-9_-]{10,600})\/?(?:[?#].*)?$/.exec(url)
  return match?.[1] ?? null
}
