import { useMemo } from 'react'
import { usePotential } from '../../store/potential'
import type { ScanStop } from '../../lib/api/endpoints'

/** A stop as the panel and map draw it. */
export type NsStop = {
  index: number
  locationId: string
  name: string
  lat: number
  lon: number
  /** Moved by route_stop_corrections; `from` is where the database had it. */
  corrected: boolean
  from: { lat: number; lon: number }
}

export const toNsStops = (stops: ScanStop[]): NsStop[] =>
  stops.map((s) => ({
    index: s.index,
    locationId: String(s.location_id),
    name: s.name ?? `Stop ${s.location_id}`,
    lat: s.latitude,
    lon: s.longitude,
    corrected: s.corrected,
    from: { lat: s.original_latitude, lon: s.original_longitude },
  }))

/** Stops of the selected route: from its latest scan, else from the route detail. */
export function useSelectedStops(): NsStop[] {
  const selectedId = usePotential((s) => s.selectedId)
  const res = usePotential((s) => (s.selectedId ? s.results[s.selectedId] : undefined))
  const detail = usePotential((s) => (s.selectedId ? s.details[s.selectedId] : undefined))
  return useMemo(() => {
    if (!selectedId) return []
    if (res?.status === 'done') return toNsStops(res.data.stops)
    if (detail?.status === 'ready') return toNsStops(detail.data.stops)
    return []
  }, [selectedId, res, detail])
}

export const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${Math.round(m)} m`)

const DAY = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const TIME = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })

/** "Thu, 10 Dec" for a YYYY-MM-DD trip date. */
export function fmtDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return y && m && d ? DAY.format(new Date(y, m - 1, d)) : isoDate
}

/** "16:07" (IST) for an ISO timestamp; "–" when missing. */
export function fmtTime(iso: string | null): string {
  if (!iso) return '–'
  const t = new Date(iso)
  return Number.isNaN(t.getTime()) ? '–' : TIME.format(t)
}

/** Whole days between a YYYY-MM-DD date and today, for "2 days ago". */
export function daysAgo(isoDate: string | null): string {
  if (!isoDate) return 'no trips'
  const [y, m, d] = isoDate.split('-').map(Number)
  const then = new Date(y, m - 1, d).getTime()
  const now = new Date(); now.setHours(0, 0, 0, 0)
  const n = Math.round((now.getTime() - then) / 86_400_000)
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 30 ? `${n} days ago` : fmtDay(isoDate)
}
