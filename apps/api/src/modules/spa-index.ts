/**
 * The SPA's `index.html`, fetched from the web container and kept briefly in
 * memory. Asset file names are hashed per build, so the cache must be short; a
 * stale copy is still better than failing when the web container restarts.
 */
const FRESH_MS = 30_000;
const STALE_OK_MS = 60 * 60_000;

let cache: { url: string; html: string; fetchedAt: number } | undefined;

export async function getSpaIndex(url: string | undefined): Promise<string | null> {
  if (!url) return null;
  const now = Date.now();
  if (cache && cache.url === url && now - cache.fetchedAt < FRESH_MS) return cache.html;

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000), redirect: 'error' });
    const html = await response.text();
    // A proxy error page must never become "the SPA": require the app's mount point.
    if (!response.ok || !html.includes('id="root"'))
      throw new Error(`unexpected index.html (${response.status})`);
    cache = { url, html, fetchedAt: now };
    return html;
  } catch {
    return cache && cache.url === url && now - cache.fetchedAt < STALE_OK_MS ? cache.html : null;
  }
}

/** Test hook. */
export function resetSpaIndexCache(): void {
  cache = undefined;
}
