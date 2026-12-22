/// <reference types="vitest/config" />
import http from 'node:http'
import https from 'node:https'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Dev-only API bridge. The browser calls same-origin /api/route-correction/...; Vite forwards:
 *   districts, routes, route-stops, corrected-routes -> VITE_DB_TARGET     (default prod-internal)
 *   anything in NEW_PATHS -> VITE_NEW_API_TARGET (default http://127.0.0.1:8000): endpoints not deployed
 *                        yet, so they reach a local internal server even when the rest goes to production
 *   fix-stops, route-order, download, potential-stops, ... -> VITE_API_BASE_URL  (default prod-internal)
 *
 * Secrets from frontend/.env stay in this Node process:
 *   JWT_TOKEN       added as the `token` header when the request has none
 *   GEMINI_API_KEY  substituted for GEMINI_KEY_PLACEHOLDER in fix-stops / route-order bodies
 * Neither is VITE_-prefixed, so neither is ever bundled into browser code.
 */
export const GEMINI_KEY_PLACEHOLDER = '__ENV_GEMINI_API_KEY__'
const PROD_INTERNAL = 'https://prod-internal.goxploronline.net'
const DB_PATHS = /^\/api\/route-correction\/(districts|routes|route-stops|corrected-routes)(\/|\?|$)/
/**
 * Endpoints that only exist on a local internal server until they are deployed, as the segment after
 * /api/route-correction/ (for example 'potential-stops'). Empty: everything is deployed.
 */
const NEW_PATHS: string[] = []
const KEYED_POSTS = /^\/api\/route-correction\/(fix-stops|route-order)(\?|$)/

function clean(v: string | undefined) {
  return (v ?? '').trim().replace(/^["']|["']$/g, '').trim()
}

function apiBridge(env: Record<string, string>): Plugin {
  const apiBase = (clean(env.VITE_API_BASE_URL) || PROD_INTERNAL).replace(/\/+$/, '')
  const jwt = clean(env.JWT_TOKEN)
  const gemini = clean(env.GEMINI_API_KEY)
  const placeholder = Buffer.from(GEMINI_KEY_PLACEHOLDER)

  return {
    name: 'route-correction-api-bridge',
    apply: 'serve',
    configureServer(server) {
      // Tells the UI which credentials the dev server can supply (never the values).
      server.middlewares.use('/__rc/dev-config', (_req, res) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ apiHost: apiBase ? new URL(apiBase).host : null, hasJwt: !!jwt, hasGemini: !!gemini }))
      })

      // POSTs that carry the Gemini key: buffer the body, swap in the key, forward without a timeout
      // (/fix-stops is long-running).
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'POST' || !KEYED_POSTS.test(req.url ?? '') || !apiBase) return next()
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          let body = Buffer.concat(chunks)
          if (gemini) {
            const parts: Buffer[] = []
            let from = 0
            for (let i = body.indexOf(placeholder); i !== -1; i = body.indexOf(placeholder, from)) {
              parts.push(body.subarray(from, i), Buffer.from(gemini))
              from = i + placeholder.length
            }
            parts.push(body.subarray(from))
            body = Buffer.concat(parts)
          }
          const target = new URL(apiBase + req.url)
          const headers: http.OutgoingHttpHeaders = {}
          for (const k of ['content-type', 'accept', 'token']) if (req.headers[k]) headers[k] = req.headers[k]
          if (!headers.token && jwt) headers.token = jwt
          headers['content-length'] = body.length
          const lib = target.protocol === 'https:' ? https : http
          const up = lib.request(target, { method: 'POST', headers, timeout: 0 }, (r) => {
            res.writeHead(r.statusCode ?? 502, { 'content-type': r.headers['content-type'] ?? 'application/json' })
            r.pipe(res)
          })
          up.on('error', (e) => {
            if (res.headersSent) return res.end()
            res.statusCode = 502
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ detail: `Dev proxy could not reach ${target.host} (${e.message})` }))
          })
          req.on('aborted', () => up.destroy())
          up.end(body)
        })
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiBase = (clean(env.VITE_API_BASE_URL) || PROD_INTERNAL).replace(/\/+$/, '')
  const dbTarget = clean(env.VITE_DB_TARGET) || PROD_INTERNAL
  const newApiTarget = clean(env.VITE_NEW_API_TARGET) || 'http://127.0.0.1:8000'
  const jwt = clean(env.JWT_TOKEN)
  const addToken = {
    configure: (proxy: { on: (e: 'proxyReq', cb: (req: http.ClientRequest) => void) => void }) => {
      proxy.on('proxyReq', (req) => { if (jwt && !req.getHeader('token')) req.setHeader('token', jwt) })
    },
  }
  return {
    plugins: [react(), tailwindcss(), apiBridge(env)],
    server: {
      port: 5173,
      proxy: {
        ...(NEW_PATHS.length
          ? { [`^/api/route-correction/(${NEW_PATHS.join('|')})(/|\\?|$)`]: { target: newApiTarget, changeOrigin: true, ...addToken } }
          : {}),
        [DB_PATHS.source]: { target: dbTarget, changeOrigin: true, ...addToken },
        '/api': { target: apiBase, changeOrigin: true, secure: true, ...addToken },
      },
    },
    // MapLibre alone is ~1 MB minified; it is one dependency, not an accidental bloat.
    build: { chunkSizeWarningLimit: 2000 },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  }
})
