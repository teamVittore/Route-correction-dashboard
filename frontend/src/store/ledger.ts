import { create } from 'zustand'
import axios from 'axios'
import {
  describeLedgerError, fetchCorrectedRows, fetchCorrectionSummary, groupLedger, LedgerUnavailableError,
  type CorrectedRouteSummary, type CorrectedStopRow, type LedgerRoute,
} from '../lib/api/corrections'
import { buildSampleCorrectedRows } from '../lib/mock/sampleData'
import { useSession } from './session'

type Status = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error'

/** What is plotted on the map: one route, or every route of a district. */
export type Plot = {
  status: 'loading' | 'ready' | 'error'
  error: string
  title: string
  subtitle: string
  routes: LedgerRoute[]
  /** What was plotted, so the page address can name it. */
  source: PlotSource
}

export type PlotSource = { kind: 'route' | 'district'; id: number }

type LedgerState = {
  status: Status
  error: string
  /** One row per route in route_stop_corrections. */
  summary: CorrectedRouteSummary[]
  sample: boolean
  district: number | 'all'
  route: number | 'all'
  /** Which routes the list shows, by how many of their stops have corrected coordinates. */
  progress: Progress
  plotted: Plot | null
  /** Focused stop inside the plot, by stopKey. */
  focusStop: string | null
  /** Which side of the correction the map shows: both overlaid, only the original, or only the corrected. */
  compare: Compare
  load: () => Promise<void>
  loadSample: () => void
  setFilter: (p: { district?: number | 'all'; route?: number | 'all' }) => void
  setProgress: (p: Progress) => void
  /** Plots the current filter: the chosen route, or every route of the chosen district. */
  preview: () => Promise<void>
  plotRoute: (routeId: number) => Promise<void>
  plotDistrict: (districtId: number) => Promise<void>
  plot: (p: null) => void
  focus: (key: string | null) => void
  setCompare: (c: Compare) => void
}

export type Compare = 'both' | 'before' | 'after'

/** none: no stop corrected yet · partial: some stops corrected · done: every stop corrected. */
export type Progress = 'all' | 'none' | 'partial' | 'done'

export function routeProgress(r: Pick<CorrectedRouteSummary, 'stop_count' | 'corrected_count'>): Exclude<Progress, 'all'> {
  if (!r.corrected_count) return 'none'
  return r.corrected_count >= r.stop_count ? 'done' : 'partial'
}

let ctrl: AbortController | null = null
let plotCtrl: AbortController | null = null
let sampleRows: CorrectedStopRow[] = []

function summarize(rows: CorrectedStopRow[]): CorrectedRouteSummary[] {
  const m = new Map<number, CorrectedRouteSummary>()
  for (const r of rows) {
    const s = m.get(r.route_id) ?? {
      district_id: r.district_id, district_name: r.district_name ?? null, route_id: r.route_id,
      route_name: r.route_name, stop_count: 0, corrected_count: 0,
    }
    s.stop_count++
    if (r.corrected_latitude !== null && r.corrected_latitude !== '') s.corrected_count++
    m.set(r.route_id, s)
  }
  return [...m.values()].sort((a, b) => a.route_id - b.route_id)
}

export const districtLabel = (s: Pick<CorrectedRouteSummary, 'district_id' | 'district_name'> | undefined) =>
  !s || s.district_id === null ? 'No district' : s.district_name?.trim() || `District ${s.district_id}`

export const useLedger = create<LedgerState>()((set, get) => {
  async function plotFiltered(filter: { districtId?: number; routeIds?: number[] }, title: string, subtitle: string) {
    const source: PlotSource = filter.routeIds ? { kind: 'route', id: filter.routeIds[0] } : { kind: 'district', id: filter.districtId! }
    plotCtrl?.abort()
    plotCtrl = new AbortController()
    const signal = plotCtrl.signal
    set({ plotted: { status: 'loading', error: '', title, subtitle, routes: [], source }, focusStop: null })
    try {
      const rows = get().sample
        ? sampleRows.filter((r) => (!filter.districtId || r.district_id === filter.districtId) && (!filter.routeIds || filter.routeIds.includes(r.route_id)))
        : await fetchCorrectedRows(filter, signal)
      const routes = groupLedger(rows)
      set({ plotted: { status: 'ready', error: '', title, subtitle, routes, source } })
    } catch (e) {
      if (axios.isCancel(e)) return
      set({ plotted: { status: 'error', error: describeLedgerError(e), title, subtitle, routes: [], source } })
    }
  }

  return {
    status: 'idle',
    error: '',
    summary: [],
    sample: false,
    district: 'all',
    route: 'all',
    progress: 'all',
    plotted: null,
    focusStop: null,
    compare: 'both',
    load: async () => {
      if (useSession.getState().mock) return get().loadSample()
      ctrl?.abort()
      ctrl = new AbortController()
      const signal = ctrl.signal
      set({ status: 'loading', error: '' })
      try {
        const summary = await fetchCorrectionSummary(signal)
        set({ status: 'ready', summary, sample: false })
      } catch (e) {
        if (axios.isCancel(e)) return
        set({ status: e instanceof LedgerUnavailableError ? 'unavailable' : 'error', error: describeLedgerError(e) })
      }
    },
    loadSample: () => {
      ctrl?.abort()
      sampleRows = buildSampleCorrectedRows()
      const summary = summarize(sampleRows)
      // Keep filters (e.g. from the page address) that exist in the sample; drop the rest.
      const { district, route } = get()
      set({
        status: 'ready', error: '', sample: true, summary,
        district: district !== 'all' && summary.some((r) => r.district_id === district) ? district : 'all',
        route: route !== 'all' && summary.some((r) => r.route_id === route) ? route : 'all',
      })
    },
    setFilter: (p) => set((s) => {
      const district = p.district ?? s.district
      let route = p.route ?? s.route
      // A route from another district is dropped when the district changes.
      if (p.district !== undefined && route !== 'all' && district !== 'all' && s.summary.find((r) => r.route_id === route)?.district_id !== district) route = 'all'
      return { district, route }
    }),
    setProgress: (progress) => set({ progress }),
    preview: async () => {
      const { district, route, summary } = get()
      if (route !== 'all') {
        const r = summary.find((x) => x.route_id === route)
        return plotFiltered({ routeIds: [route] }, r?.route_name?.trim() || `Route ${route}`, `${districtLabel(r)} · Route ${route}`)
      }
      if (district !== 'all') return get().plotDistrict(district)
    },
    plotDistrict: async (districtId) => {
      const rs = get().summary.filter((x) => x.district_id === districtId)
      return plotFiltered({ districtId }, districtLabel(rs[0] ?? { district_id: districtId, district_name: null }), `All ${rs.length} route${rs.length === 1 ? '' : 's'} in the district`)
    },
    plotRoute: async (routeId) => {
      const r = get().summary.find((x) => x.route_id === routeId)
      return plotFiltered({ routeIds: [routeId] }, r?.route_name?.trim() || `Route ${routeId}`, `${districtLabel(r)} · Route ${routeId}`)
    },
    plot: () => { plotCtrl?.abort(); set({ plotted: null, focusStop: null, compare: 'both' }) },
    focus: (focusStop) => set({ focusStop }),
    setCompare: (compare) => set({ compare }),
  }
})
