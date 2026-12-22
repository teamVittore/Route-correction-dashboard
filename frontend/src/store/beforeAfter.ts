import { create } from 'zustand'
import type { Compare, Plot } from './ledger'
import { FileReadError, readBeforeAfterFile, type BeforeAfterFile } from '../lib/beforeAfterFile'

/**
 * Before / after of a corrected file from the route correction tool. Everything stays in this
 * tab's memory: nothing is uploaded or saved, and a refresh forgets the file.
 */
type Status = 'empty' | 'reading' | 'ready' | 'error'

type BeforeAfterState = {
  status: Status
  error: string
  hint: string
  file: BeforeAfterFile | null
  plotted: Plot | null
  focusStop: string | null
  compare: Compare
  open: (file: File) => Promise<void>
  close: () => void
  plotRoute: (routeId: number) => void
  /** Every route with at least one moved stop. */
  plotChanged: () => void
  plot: (p: null) => void
  focus: (key: string | null) => void
  setCompare: (c: Compare) => void
}

let reading = 0

export const useBeforeAfter = create<BeforeAfterState>()((set, get) => ({
  status: 'empty',
  error: '',
  hint: '',
  file: null,
  plotted: null,
  focusStop: null,
  compare: 'both',
  open: async (f) => {
    const n = ++reading
    set({ status: 'reading', error: '', hint: '', plotted: null, focusStop: null, compare: 'both' })
    try {
      const file = await readBeforeAfterFile(f)
      if (n !== reading) return
      set({ status: 'ready', file })
      // One route: plot it straight away.
      if (file.routes.length === 1) get().plotRoute(file.routes[0].routeId)
    } catch (e) {
      if (n !== reading) return
      const known = e instanceof FileReadError
      set({
        status: 'error', file: null,
        error: known ? e.message : 'Could not read this file.',
        hint: known ? e.hint ?? '' : 'Open the .xlsx or .csv the route correction tool wrote.',
      })
    }
  },
  close: () => { reading++; set({ status: 'empty', error: '', hint: '', file: null, plotted: null, focusStop: null, compare: 'both' }) },
  plotRoute: (routeId) => {
    const r = get().file?.routes.find((x) => x.routeId === routeId)
    if (!r) return
    set({
      plotted: { status: 'ready', error: '', title: r.routeName, subtitle: `Route ${r.routeId}`, routes: [r], source: { kind: 'route', id: r.routeId } },
      focusStop: null,
    })
  },
  plotChanged: () => {
    const routes = get().file?.routes.filter((r) => r.moved.length) ?? []
    if (!routes.length) return
    set({
      plotted: { status: 'ready', error: '', title: 'All changed routes', subtitle: `${routes.length} route${routes.length === 1 ? '' : 's'} with moved stops`, routes, source: { kind: 'district', id: 0 } },
      focusStop: null,
    })
  },
  plot: () => set({ plotted: null, focusStop: null, compare: 'both' }),
  focus: (focusStop) => set({ focusStop }),
  setCompare: (compare) => set({ compare }),
}))
