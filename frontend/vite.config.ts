/// <reference types="vitest/config" />
import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Dev-only API bridge. The browser calls same-origin /api/route-correction/...; Vite forwards:
 *   districts, routes, route-stops, corrected-routes -> VITE_DB_TARGET     (default http://127.0.0.1:8000)
 *   fix-stops, route-order, download, ... -> VITE_API_BASE_URL  (the deployed internal server)
 *
 * Secrets from frontend/.env stay in this Node process:
 *   JWT_TOKEN       added as the `token` header when the request has none
 *   GEMINI_API_KEY  substituted for GEMINI_KEY_PLACEHOLDER in fix-stops / route-order bodies
 * Neither is VITE_-prefixed, so neither is ever bundled into browser code.
 */
export const GEMINI_KEY_PLACEHOLDER = '__ENV_GEMINI_API_KEY__'
const DB_PATHS = /^\/api\/route-correction\/(districts|routes|route-stops|corrected-routes)(\/|\?|$)/
const KEYED_POSTS = /^\/api\/route-correction\/(fix-stops|route-order)(\?|$)/

function clean(v: string | undefined) {
  return (v ?? '').trim().replace(/^["']|["']$/g, '').trim()
}

/**
 * Password gate (dev and preview servers). With DASHBOARD_PASSWORD set in frontend/.env, every
 * /api request needs a session cookie, which POST /__rc/login hands out for the right password.
 * The cookie is HttpOnly and signed with a key derived from the password and JWT, so changing
 * either signs everyone out. No password = no gate.
 *   GET  /__rc/session  -> { required, authed }
 *   POST /__rc/login    { password } -> 204 + cookie | 401 | 429 after repeated misses
 *   POST /__rc/logout   -> 204, cookie cleared
 */
const SESSION_COOKIE = 'rc_session'
const SESSION_MS = 12 * 60 * 60 * 1000
const MAX_MISSES = 5
const LOCK_MS = 60_000

function passwordGate(env: Record<string, string>): Plugin {
  const password = clean(env.DASHBOARD_PASSWORD)
  const key = crypto.createHash('sha256').update(JSON.stringify(['rc-session', password, clean(env.JWT_TOKEN)])).digest()
  const sign = (exp: string) => crypto.createHmac('sha256', key).update(exp).digest('base64url')
  const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && crypto.timingSafeEqual(a, b)
  const hash = (v: string) => crypto.createHash('sha256').update(v).digest()

  const hasSession = (req: Connect.IncomingMessage) => {
    const raw = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    const [exp, sig] = (raw?.slice(SESSION_COOKIE.length + 1) ?? '').split('.')
    if (!exp || !sig || !(Number(exp) > Date.now())) return false
    return sameBytes(Buffer.from(sig), Buffer.from(sign(exp)))
  }
  const cookie = (value: string, maxAgeS: number) =>
    `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeS}`

  // Wrong guesses per client address: after MAX_MISSES in a row, refuse logins for LOCK_MS.
  const misses = new Map<string, { n: number; until: number }>()

  const send = (res: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, body === undefined ? headers : { 'content-type': 'application/json', ...headers })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }

  const gate: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '').split('?')[0]
    if (path === '/__rc/session') return send(res, 200, { required: !!password, authed: !password || hasSession(req) })
    if (!password) return next()

    if (path === '/__rc/logout' && req.method === 'POST') return send(res, 204, undefined, { 'set-cookie': cookie('', 0) })

    if (path === '/__rc/login' && req.method === 'POST') {
      const ip = req.socket.remoteAddress ?? '?'
      const m = misses.get(ip) ?? { n: 0, until: 0 }
      if (m.until > Date.now()) return send(res, 429, { detail: 'Too many wrong attempts. Wait a minute and try again.' })
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => { size += c.length; if (size <= 1024) chunks.push(c) })
      req.on('end', () => {
        let given = ''
        try { given = String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { password?: unknown }).password ?? '') } catch { /* empty */ }
        if (size > 1024 || !sameBytes(hash(given.trim()), hash(password))) {
          m.n++
          if (m.n >= MAX_MISSES) { m.n = 0; m.until = Date.now() + LOCK_MS }
          misses.set(ip, m)
          return send(res, 401, { detail: 'Wrong password.' })
        }
        misses.delete(ip)
        const exp = String(Date.now() + SESSION_MS)
        send(res, 204, undefined, { 'set-cookie': cookie(`${exp}.${sign(exp)}`, SESSION_MS / 1000) })
      })
      return
    }

    if (path.startsWith('/api/') && !hasSession(req)) {
      return send(res, 401, { detail: 'Your dashboard session ended. Reload the page and sign in again.', code: 'rc_login' })
    }
    next()
  }

  return {
    name: 'route-correction-password-gate',
    // Registered before Vite's own middlewares (and the /api proxy), so nothing reaches the API ungated.
    configureServer(server) { server.middlewares.use(gate) },
    configurePreviewServer(server) { server.middlewares.use(gate) },
  }
}

function apiBridge(env: Record<string, string>): Plugin {
  const apiBase = clean(env.VITE_API_BASE_URL).replace(/\/+$/, '')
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
  const apiBase = clean(env.VITE_API_BASE_URL).replace(/\/+$/, '')
  const dbTarget = clean(env.VITE_DB_TARGET) || 'http://127.0.0.1:8000'
  const jwt = clean(env.JWT_TOKEN)
  const addToken = {
    configure: (proxy: { on: (e: 'proxyReq', cb: (req: http.ClientRequest) => void) => void }) => {
      proxy.on('proxyReq', (req) => { if (jwt && !req.getHeader('token')) req.setHeader('token', jwt) })
    },
  }
  return {
    // passwordGate first: its middleware must run before the API bridge.
    plugins: [passwordGate(env), react(), tailwindcss(), apiBridge(env)],
    server: {
      port: 5173,
      proxy: {
        [DB_PATHS.source]: { target: dbTarget, changeOrigin: true, ...addToken },
        ...(apiBase ? { '/api': { target: apiBase, changeOrigin: true, secure: true, ...addToken } } : {}),
      },
    },
    // MapLibre alone is ~1 MB minified; it is one dependency, not an accidental bloat.
    build: { chunkSizeWarningLimit: 2000 },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  }
})
