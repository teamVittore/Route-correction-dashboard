import { create } from 'zustand'

/**
 * Sign-in against the internal server (the same one as the API, VITE_API_BASE_URL, unless
 * VITE_AUTH_BASE_URL overrides it): POST {AUTH_BASE_URL}/api/route-correction/login with
 * email + password returns a JWT, which then goes in the `token` header of every API call.
 *
 * The token is kept in sessionStorage: it survives a reload but not closing the tab, and is
 * dropped when it expires (the server issues 12-hour tokens).
 */
export const AUTH_BASE_URL = (import.meta.env.VITE_AUTH_BASE_URL || import.meta.env.VITE_API_BASE_URL || '')
  .trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '')
const LOGIN_URL = `${AUTH_BASE_URL}/api/route-correction/login`

/** Set by the Playwright config only: the tests drive the app, not the sign-in screen. */
export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === '1'

const STORAGE_KEY = 'rc-auth'

type Saved = { token: string; email: string; expiresAt: number }

type AuthState = {
  status: 'open' | 'locked'
  token: string
  email: string
  /** Resolves to an error message, or '' on success. */
  login: (email: string, password: string) => Promise<string>
  logout: () => void
}

function readSaved(): Saved | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Saved | null
    return s?.token && s.expiresAt > Date.now() + 5_000 ? s : null
  } catch {
    return null
  }
}

let expiryTimer: ReturnType<typeof setTimeout> | undefined
function scheduleExpiry(expiresAt: number) {
  clearTimeout(expiryTimer)
  // Signs out when the token runs out, instead of letting requests start failing with 401.
  expiryTimer = setTimeout(() => useAuth.getState().logout(), Math.max(0, expiresAt - Date.now()))
}

const saved = AUTH_DISABLED ? null : readSaved()

export const useAuth = create<AuthState>()((set) => ({
  status: AUTH_DISABLED || saved ? 'open' : 'locked',
  token: saved?.token ?? '',
  email: saved?.email ?? '',
  login: async (email, password) => {
    let r: Response
    try {
      r = await fetch(LOGIN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      })
    } catch {
      return `Could not reach the sign-in server at ${AUTH_BASE_URL || 'this site'}. Check your connection and try again.`
    }
    const body = (await r.json().catch(() => ({}))) as { token?: string; expires_at?: string; user?: { email?: string }; detail?: unknown }
    if (!r.ok || !body.token) {
      // 404, or 405 from the server's catch-all page route: the server does not have /login yet.
      if (r.status === 404 || r.status === 405) return `Sign-in is not available on ${AUTH_BASE_URL || 'this site'} yet: the server does not have /api/route-correction/login.`
      return typeof body.detail === 'string' ? body.detail : `Sign-in failed (${r.status}).`
    }
    const expiresAt = Date.parse(body.expires_at ?? '') || Date.now() + 12 * 3600_000
    const s: Saved = { token: body.token, email: body.user?.email ?? email.trim().toLowerCase(), expiresAt }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s))
    scheduleExpiry(expiresAt)
    set({ status: 'open', token: s.token, email: s.email })
    return ''
  },
  logout: () => {
    clearTimeout(expiryTimer)
    sessionStorage.removeItem(STORAGE_KEY)
    // A fresh load drops everything loaded while signed in.
    window.location.reload()
  },
}))

if (saved) scheduleExpiry(saved.expiresAt)

/** The signed-in token, or '' (not signed in, or sign-in turned off). */
export const authToken = () => useAuth.getState().token

/** Message for a 401 from the API while signed in. */
export const SIGNED_OUT_MESSAGE = 'The server did not accept your sign-in. Sign out and sign in again.'
