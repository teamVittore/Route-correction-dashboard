import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createApiClient, GEMINI_KEY_PLACEHOLDER } from '../lib/api/client'
import { mockSettings, type MockScenario } from '../lib/mock/server'
import { authToken } from './auth'

type Theme = 'dark' | 'light'

/** What the Vite dev server can supply from frontend/.env (flags only, never the values). */
export type DevConfig = { apiHost: string | null; hasJwt: boolean; hasGemini: boolean }

type SessionState = {
  baseUrl: string
  mock: boolean
  theme: Theme
  scenario: MockScenario
  /** Secrets: memory only, never persisted. */
  token: string
  apiKey: string
  connectOpen: boolean
  dev: DevConfig | null
  set: (p: Partial<Pick<SessionState, 'baseUrl' | 'mock' | 'token' | 'apiKey' | 'connectOpen' | 'scenario'>>) => void
  toggleTheme: () => void
  clearSecrets: () => void
}

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      // In dev, '' = the Vite bridge (see vite.config.ts). A production build calls VITE_API_BASE_URL.
      baseUrl: import.meta.env.DEV ? '' : (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, ''),
      mock: false,
      theme: 'light',
      scenario: 'normal',
      token: '',
      apiKey: '',
      connectOpen: false,
      dev: null,
      set: (p) => {
        if (p.scenario) mockSettings.scenario = p.scenario
        set(p)
      },
      toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      clearSecrets: () => set({ token: '', apiKey: '' }),
    }),
    {
      name: 'rc-session-v3',
      partialize: (s) => ({ baseUrl: s.baseUrl, mock: s.mock, theme: s.theme }),
    },
  ),
)

/** In mock mode the dashboard works without real credentials. */
export function effectiveCredentials() {
  const s = useSession.getState()
  return {
    // Live + dev: the bridge adds the JWT header and swaps the placeholder for GEMINI_API_KEY.
    // A token pasted in Connection settings wins over the signed-in one.
    token: s.token || authToken() || (s.mock ? 'mock-jwt' : ''),
    apiKey: s.apiKey || (s.mock ? 'mock-gemini-key' : s.dev?.hasGemini ? GEMINI_KEY_PLACEHOLDER : ''),
  }
}

export function isConnected(s: Pick<SessionState, 'mock' | 'token' | 'apiKey' | 'dev'>) {
  return s.mock || ((!!s.token || !!authToken() || !!s.dev?.hasJwt) && (!!s.apiKey || !!s.dev?.hasGemini))
}

/** Enough to call endpoints that need only the JWT (no Gemini key), such as /potential-stops. */
export function hasToken(s: Pick<SessionState, 'mock' | 'token' | 'dev'>) {
  return s.mock || !!s.token || !!authToken() || !!s.dev?.hasJwt
}

/** In dev, learn which credentials frontend/.env provides. */
export async function loadDevConfig() {
  if (!import.meta.env.DEV) return
  try {
    const r = await fetch('/__rc/dev-config')
    if (r.ok) useSession.setState({ dev: (await r.json()) as DevConfig })
  } catch { /* not running under the Vite dev server */ }
}

export function getApi() {
  const s = useSession.getState()
  return createApiClient({ baseUrl: s.baseUrl, token: effectiveCredentials().token, mock: s.mock })
}
