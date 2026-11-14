/**
 * Platform mode: the hostname is the root domain itself (no association
 * subdomain), so there is no tenant to bootstrap. In production set
 * `VITE_ROOT_DOMAIN` at build time; in development the root is `localhost`
 * (associations live on `<slug>.localhost`).
 */
const ROOT_DOMAIN: string = (
  (import.meta.env.VITE_ROOT_DOMAIN as string | undefined) ?? "localhost"
).toLowerCase()

export function isPlatformHost(hostname = window.location.hostname): boolean {
  const host = hostname.toLowerCase()
  return host === ROOT_DOMAIN || host === `www.${ROOT_DOMAIN}`
}

/** `https://<slug>.<root>` with the current scheme and port. */
export function associationUrl(slug: string, path = "/"): string {
  const { protocol, port } = window.location
  return `${protocol}//${slug}.${ROOT_DOMAIN}${port ? `:${port}` : ""}${path}`
}

export function rootDomain(): string {
  return ROOT_DOMAIN
}

/** URL on the platform (root domain) with the current scheme and port, e.g. `/start`. */
export function platformUrl(path = "/"): string {
  const { protocol, port } = window.location
  return `${protocol}//${ROOT_DOMAIN}${port ? `:${port}` : ""}${path}`
}
