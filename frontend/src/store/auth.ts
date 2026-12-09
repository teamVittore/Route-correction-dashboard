import { create } from 'zustand'

/**
 * The dashboard password gate (passwordGate in vite.config.ts). The password is checked by the
 * dev / preview server, which answers with an HttpOnly cookie: this store only knows whether a
 * sign-in is needed and whether it happened, never the password or the cookie.
 */
type AuthState = {
  status: 'checking' | 'open' | 'locked'
  /** True when the server asks for a password (shows the sign-out button). */
  required: boolean
  check: () => Promise<void>
  /** Resolves to an error message, or '' on success. */
  login: (password: string) => Promise<string>
  logout: () => Promise<void>
}

export const useAuth = create<AuthState>()((set) => ({
  status: 'checking',
  required: false,
  check: async () => {
    try {
      const r = await fetch('/__rc/session', { cache: 'no-store' })
      const s = (await r.json()) as { required?: boolean; authed?: boolean }
      set({ required: !!s.required, status: s.required && !s.authed ? 'locked' : 'open' })
    } catch {
      // No gate on this server (e.g. the built files hosted elsewhere): nothing to sign in to.
      set({ required: false, status: 'open' })
    }
  },
  login: async (password) => {
    try {
      const r = await fetch('/__rc/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (r.ok) { set({ status: 'open' }); return '' }
      const detail = ((await r.json().catch(() => ({}))) as { detail?: string }).detail
      return detail || `Sign-in failed (${r.status}).`
    } catch {
      return 'Could not reach the dashboard server.'
    }
  },
  logout: async () => {
    await fetch('/__rc/logout', { method: 'POST' }).catch(() => {})
    // A fresh load drops everything loaded while signed in.
    window.location.reload()
  },
}))

/** The gate's 401: the session cookie is missing or expired (not the JWT). */
export function isGateRejection(data: unknown) {
  return !!data && typeof data === 'object' && (data as { code?: unknown }).code === 'rc_login'
}
