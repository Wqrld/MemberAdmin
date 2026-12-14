import http from "node:http"

/**
 * fetch-like helper over node:http. Node's fetch (undici) silently drops the
 * `Host` header, which the API needs to resolve the tenant.
 */
export function hfetch(
  url: string,
  init: {
    method?: string
    headers?: Record<string, string>
    body?: string | Buffer | FormData
  } = {}
): Promise<Response> {
  return new Promise((resolve, reject) => {
    void (async () => {
      let body: Buffer | string | undefined
      const headers = { ...(init.headers ?? {}) }
      if (init.body instanceof FormData) {
        const r = new Response(init.body)
        headers["content-type"] = r.headers.get("content-type")!
        body = Buffer.from(await r.arrayBuffer())
      } else body = init.body
      const u = new URL(url)
      const req = http.request(
        {
          host: u.hostname,
          port: u.port,
          path: u.pathname + u.search,
          method: init.method ?? "GET",
          headers,
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on("data", (c: Buffer) => chunks.push(c))
          res.on("end", () => {
            const h = new Headers()
            for (const [k, v] of Object.entries(res.headers))
              for (const x of Array.isArray(v) ? v : [v])
                if (x !== undefined) h.append(k, x)
            const status = res.statusCode ?? 0
            const nullBody = status === 204 || status === 304
            resolve(
              new Response(nullBody ? null : Buffer.concat(chunks), {
                status,
                headers: h,
              })
            )
          })
        }
      )
      req.on("error", reject)
      if (body !== undefined) req.write(body)
      req.end()
    })()
  })
}
