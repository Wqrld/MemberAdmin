/**
 * The platform's root domain. Associations live on `<slug>.<root>`, the
 * platform's own pages (landing, sign-up) on the bare root.
 *
 * Not baked into the build: the API owns `ROOT_DOMAIN` and sends it with the
 * bootstrap, and `<HostGate>` stores it here before anything that links across
 * hosts renders. So one SPA build works on any domain.
 */
let ROOT_DOMAIN: string | undefined

export function setRootDomain(domain: string): void {
  ROOT_DOMAIN = domain.toLowerCase()
}

export function rootDomain(): string {
  if (!ROOT_DOMAIN)
    throw new Error("rootDomain() used before the host bootstrap set it")
  return ROOT_DOMAIN
}

/** `https://<slug>.<root>` with the current scheme and port. */
export function associationUrl(slug: string, path = "/"): string {
  const { protocol, port } = window.location
  return `${protocol}//${slug}.${rootDomain()}${port ? `:${port}` : ""}${path}`
}

/** URL on the platform (root domain) with the current scheme and port, e.g. `/start`. */
export function platformUrl(path = "/"): string {
  const { protocol, port } = window.location
  return `${protocol}//${rootDomain()}${port ? `:${port}` : ""}${path}`
}
