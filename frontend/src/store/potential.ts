import { create } from 'zustand'
import {
  fetchTrails, MAX_TRAIL_TRIPS, potentialStops, scanRouteDetail, scanRoutes,
  type PotentialStopsOptions, type PotentialStopsResponse, type ScanRoute, type ScanRouteDetail, type Trail,
} from '../lib/api/endpoints'
import { toFriendlyError, type FriendlyError } from '../lib/api/errors'
import { getApi } from './session'
import { useUi } from './ui'

/**
 * New stops: places the buses stop at that are not on a route's stop list, found by
 * GET /potential-stops from recent trips' GPS. Recommendation only.
 *
 * The tool has its own route list (GET /potential-stops/routes: routes with corrected stops in
 * route_stop_corrections and at least 2 completed trips), so it does not need routes loaded
 * through Recalibrate. Firebase GPS trails of chosen trip days can be drawn on the map.
 */
export type PotentialResult =
  | { status: 'loading' }
  | { status: 'done'; data: PotentialStopsResponse; at: number }
  | { status: 'error'; error: FriendlyError }

export type Load<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: FriendlyError }

export const DEFAULT_POTENTIAL_OPTIONS: PotentialStopsOptions = {
  tripCount: 20,
  stopDistanceM: 400,
  routeOffsetM: 400,
  withNames: true,
}

/** GPS trails on the map for the selected route. */
export type TrailsState = {
  routeId: number | null
  /** Trips whose trails are drawn (newest first). */
  shown: number[]
  /** Trips hidden from the map without unloading them. */
  hidden: number[]
  /** One trail highlighted (others dimmed, its GPS pings shown). */
  focused: number | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: FriendlyError | null
}

const NO_TRAILS: TrailsState = { routeId: null, shown: [], hidden: [], focused: null, status: 'idle', error: null }

type PotentialState = {
  routes: Load<ScanRoute[]>
  district: number | 'all'
  selectedId: number | null
  details: Record<number, Load<ScanRouteDetail>>
  results: Record<number, PotentialResult>
  options: PotentialStopsOptions
  /** Index (into the selected route's potential_stops) highlighted on the map. */
  focused: number | null
  batch: { running: boolean; done: number; total: number } | null
  /** Loaded trails by trip id (kept while the page is open). */
  trailCache: Record<number, Trail>
  trails: TrailsState

  loadRoutes: (force?: boolean) => Promise<void>
  setDistrict: (d: number | 'all') => void
  selectRoute: (id: number | null) => void
  setOptions: (p: Partial<PotentialStopsOptions>) => void
  focus: (i: number | null) => void
  scan: (routeId: number, opts?: { silent?: boolean; signal?: AbortSignal; tripIds?: number[] }) => Promise<void>
  scanAll: (routeIds: number[]) => Promise<void>
  stopBatch: () => void
  showTrails: (routeId: number, tripIds: number[]) => Promise<void>
  toggleTrail: (tripId: number) => void
  focusTrail: (tripId: number | null) => void
  clearTrails: () => void
  clear: () => void
}

let batchCtrl: AbortController | null = null
let detailCtrl: AbortController | null = null
let trailsCtrl: AbortController | null = null

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const usePotential = create<PotentialState>((set, get) => ({
  routes: { status: 'idle' },
  district: 'all',
  selectedId: null,
  details: {},
  results: {},
  options: DEFAULT_POTENTIAL_OPTIONS,
  focused: null,
  batch: null,
  trailCache: {},
  trails: NO_TRAILS,

  loadRoutes: async (force = false) => {
    const cur = get().routes
    if (!force && (cur.status === 'loading' || cur.status === 'ready')) return
    set({ routes: { status: 'loading' } })
    try {
      const data = await scanRoutes(getApi())
      set({ routes: { status: 'ready', data } })
    } catch (e) {
      set({ routes: { status: 'error', error: toFriendlyError(e, 'potential-stops') } })
    }
  },

  setDistrict: (district) => set({ district }),

  selectRoute: (id) => {
    if (id === get().selectedId) return
    trailsCtrl?.abort()
    set({ selectedId: id, focused: null, trails: NO_TRAILS })
    if (id === null) return
    const d = get().details[id]
    if (d?.status === 'ready' || d?.status === 'loading') return
    detailCtrl?.abort()
    const ctl = (detailCtrl = new AbortController())
    set((s) => ({ details: { ...s.details, [id]: { status: 'loading' } } }))
    scanRouteDetail(getApi(), id, ctl.signal)
      .then((data) => set((s) => ({ details: { ...s.details, [id]: { status: 'ready', data } } })))
      .catch((e) => {
        if (ctl.signal.aborted) {
          set((s) => { const { [id]: _drop, ...rest } = s.details; void _drop; return { details: rest } })
          return
        }
        set((s) => ({ details: { ...s.details, [id]: { status: 'error', error: toFriendlyError(e, 'potential-stops') } } }))
      })
  },

  setOptions: (p) => set((s) => ({ options: { ...s.options, ...p } })),
  focus: (focused) => set({ focused }),

  scan: async (routeId, opts = {}) => {
    set((s) => ({ results: { ...s.results, [routeId]: { status: 'loading' } }, focused: null }))
    try {
      const data = await potentialStops(getApi(), { routeId, tripIds: opts.tripIds, ...get().options }, opts.signal)
      set((s) => ({ results: { ...s.results, [routeId]: { status: 'done', data, at: Date.now() } } }))
      if (!opts.silent) {
        const n = data.potential_stops.length
        useUi.getState().toast(
          n
            ? { tone: 'warning', title: `Route ${routeId}: ${plural(n, 'new stop')} found`, message: `From ${plural(data.trips_used, 'trip')}. They are marked on the map.` }
            : { tone: 'success', title: `Route ${routeId}: no new stops`, message: `Every place the buses stop on ${plural(data.trips_used, 'trip')} is a listed stop.` },
        )
      }
    } catch (e) {
      if (opts.signal?.aborted) {
        set((s) => { const { [routeId]: _drop, ...rest } = s.results; void _drop; return { results: rest } })
        return
      }
      const error = toFriendlyError(e, 'potential-stops')
      set((s) => ({ results: { ...s.results, [routeId]: { status: 'error', error } } }))
      if (!opts.silent) useUi.getState().toast({ tone: 'error', title: error.title, message: error.message })
    }
  },

  scanAll: async (routeIds) => {
    if (!routeIds.length || get().batch?.running) return
    batchCtrl = new AbortController()
    const signal = batchCtrl.signal
    set({ batch: { running: true, done: 0, total: routeIds.length } })
    for (const id of routeIds) {
      if (signal.aborted) break
      await get().scan(id, { silent: true, signal })
      set((s) => ({ batch: s.batch && { ...s.batch, done: s.batch.done + 1 } }))
    }
    const results = get().results
    let found = 0, withNew = 0
    for (const id of routeIds) {
      const x = results[id]
      if (x?.status === 'done' && x.data.potential_stops.length) { withNew++; found += x.data.potential_stops.length }
    }
    set((s) => ({ batch: s.batch && { ...s.batch, running: false } }))
    if (!signal.aborted) {
      useUi.getState().toast({
        tone: found ? 'warning' : 'success',
        title: 'Network scan complete',
        message: found ? `${plural(found, 'new stop')} on ${plural(withNew, 'route')}.` : 'No route has unlisted stops.',
      })
    }
    batchCtrl = null
  },

  stopBatch: () => {
    batchCtrl?.abort()
    set((s) => ({ batch: s.batch && { ...s.batch, running: false } }))
  },

  showTrails: async (routeId, tripIds) => {
    trailsCtrl?.abort()
    const ids = tripIds.slice(0, MAX_TRAIL_TRIPS * 2)
    const missing = ids.filter((id) => !get().trailCache[id])
    set({ trails: { routeId, shown: ids, hidden: [], focused: null, status: missing.length ? 'loading' : 'ready', error: null } })
    if (!missing.length) return
    const ctl = (trailsCtrl = new AbortController())
    try {
      const loaded = await fetchTrails(getApi(), routeId, missing, ctl.signal)
      set((s) => ({
        trailCache: { ...s.trailCache, ...Object.fromEntries(loaded.map((t) => [t.trip_id, t])) },
        trails: s.trails.routeId === routeId ? { ...s.trails, status: 'ready' } : s.trails,
      }))
      const empty = loaded.filter((t) => !t.point_count).length
      if (empty === loaded.length) {
        useUi.getState().toast({ tone: 'warning', title: 'No GPS recorded', message: `Firebase has no location pings for ${empty === 1 ? 'this trip' : `these ${empty} trips`}.` })
      }
    } catch (e) {
      if (ctl.signal.aborted) return
      set((s) => ({ trails: { ...s.trails, status: 'error', error: toFriendlyError(e, 'potential-stops') } }))
    }
  },

  toggleTrail: (tripId) => set((s) => {
    const hidden = s.trails.hidden.includes(tripId) ? s.trails.hidden.filter((x) => x !== tripId) : [...s.trails.hidden, tripId]
    return { trails: { ...s.trails, hidden, focused: s.trails.focused === tripId ? null : s.trails.focused } }
  }),

  focusTrail: (focused) => set((s) => ({ trails: { ...s.trails, focused } })),

  clearTrails: () => {
    trailsCtrl?.abort()
    set({ trails: NO_TRAILS })
  },

  clear: () => {
    batchCtrl?.abort()
    trailsCtrl?.abort()
    set({ results: {}, batch: null, focused: null, trails: NO_TRAILS })
  },
}))

/** Trip days, newest first, each with its trips. */
export function groupByDay<T extends { trip_date: string }>(trips: T[]): { date: string; trips: T[] }[] {
  const m = new Map<string, T[]>()
  for (const t of trips) m.set(t.trip_date, [...(m.get(t.trip_date) ?? []), t])
  return [...m].sort((a, b) => b[0].localeCompare(a[0])).map(([date, list]) => ({ date, trips: list }))
}

/**
 * One Firebase orange per trip day, so several days read apart on the map. Ordered for contrast
 * between neighbours; repeats after eight days.
 */
export const DAY_COLORS = ['#ff6d00', '#ffb300', '#d84315', '#ffd54f', '#ef6c00', '#ff8a65', '#bf360c', '#ffa726'] as const
