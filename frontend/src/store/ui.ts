import { create } from 'zustand'

export type Mode = 'fix' | 'order' | 'stops' | 'jobs'
/**
 * landing = start screen over the drifting map; workspace = the tools; ledger = corrected routes;
 * beforeAfter = a corrected file from the route correction tool, plotted before and after (not saved).
 */
export type Screen = 'landing' | 'workspace' | 'ledger' | 'beforeAfter'
export type Toast = { id: number; tone: 'info' | 'success' | 'warning' | 'error'; title: string; message?: string }

type UiState = {
  screen: Screen
  mode: Mode
  paletteOpen: boolean
  shortcutsOpen: boolean
  toasts: Toast[]
  /** Increment to ask the map to re-fit the current content. */
  fitNonce: number
  setScreen: (s: Screen) => void
  /** Also opens the workspace (e.g. from the command palette on the landing screen). */
  setMode: (m: Mode) => void
  setPalette: (o: boolean) => void
  setShortcuts: (o: boolean) => void
  toast: (t: Omit<Toast, 'id'>) => void
  dismiss: (id: number) => void
  refit: () => void
}

let nextId = 1
export const useUi = create<UiState>((set) => ({
  screen: 'landing',
  mode: 'fix',
  paletteOpen: false,
  shortcutsOpen: false,
  toasts: [],
  fitNonce: 0,
  setScreen: (screen) => set({ screen }),
  setMode: (mode) => set({ mode, screen: 'workspace' }),
  setPalette: (paletteOpen) => set({ paletteOpen }),
  setShortcuts: (shortcutsOpen) => set({ shortcutsOpen }),
  toast: (t) => {
    const id = nextId++
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), t.tone === 'error' ? 8000 : 4500)
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
  refit: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
}))
