import axios from 'axios'
import { db, describeDbError } from './routeStops'
import { haversine, type LatLon } from '../geo'

/**
 * The route_stop_corrections table (docs/sql/route_stop_corrections.sql), through the internal
 * server's /api/route-correction/corrected-routes endpoints. The server only ever writes to that table.
 */

/** GET /corrected-routes/summary: one row per route in the table. */
export type CorrectedRouteSummary = {
  district_id: number | null
  district_name: string | null
  route_id: number
  route_name: string | null
  stop_count: number
  corrected_count: number
}

/** GET /corrected-routes: one row per stop. */
export type CorrectedStopRow = {
  district_id: number | null
  district_name?: string | null
  route_id: number
  route_name: string | null
  stop_sequence: number
  location_id: number
  location_name: string | null
  latitude: number | string
  longitude: number | string
  corrected_latitude: number | string | null
  corrected_longitude: number | string | null
}

export type LedgerStop = {
  routeId: number
  seq: number
  locationId: string
  name: string
  from: LatLon
  /** Null when the stop was not moved. */
  to: LatLon | null
  distance: number
}

export type LedgerRoute = {
  key: string
  districtId: number | null
  districtName: string | null
  routeId: number
  routeName: string
  stops: LedgerStop[]
  moved: LedgerStop[]
  maxShift: number
  totalShift: number
}

/** Row sent to the upload endpoints: matched to the table by location_id only. */
export type UploadRow = {
  location_id: number
  corrected_latitude: number
  corrected_longitude: number
}

export type UploadAction = 'update' | 'unchanged' | 'error'

/** One per distinct location_id in the upload. */
export type UploadPreviewRow = UploadRow & {
  row: number
  location_name: string | null
  district_id: number | null
  district_name: string | null
  latitude: number | null
  longitude: number | null
  /** Rows of route_stop_corrections (route stops) that get these coordinates. */
  stop_rows: number
  route_count: number
  shift_m: number | null
  action: UploadAction
  error: string | null
}

export type UploadPreview = { counts: Record<UploadAction, number>; rows: UploadPreviewRow[] }
export type UploadResult = { locations_updated: number; stop_rows_updated: number; unchanged: number; skipped: number }

export class LedgerUnavailableError extends Error {
  constructor() {
    super('The corrected-routes endpoints are not on the server yet. Restart the internal server so it picks them up.')
    this.name = 'LedgerUnavailableError'
  }
}

const notFoundAsUnavailable = (e: unknown): never => {
  if (axios.isAxiosError(e) && e.response?.status === 404) throw new LedgerUnavailableError()
  throw e
}

export async function fetchCorrectionSummary(signal?: AbortSignal, districtId?: number): Promise<CorrectedRouteSummary[]> {
  try {
    const res = await db().get<CorrectedRouteSummary[]>('/corrected-routes/summary', { signal, params: districtId ? { district_id: districtId } : undefined })
    if (!Array.isArray(res.data)) throw new Error('Unexpected response from /corrected-routes/summary.')
    return res.data
  } catch (e) {
    return notFoundAsUnavailable(e)
  }
}

export async function fetchCorrectedRows(
  filter: { districtId?: number; routeIds?: number[] },
  signal?: AbortSignal,
): Promise<CorrectedStopRow[]> {
  const params: Record<string, string | number> = {}
  if (filter.districtId) params.district_id = filter.districtId
  if (filter.routeIds?.length) params.route_ids = filter.routeIds.join(',')
  try {
    const res = await db().get<CorrectedStopRow[]>('/corrected-routes', { params, signal })
    if (!Array.isArray(res.data)) throw new Error('Unexpected response from /corrected-routes.')
    return res.data
  } catch (e) {
    return notFoundAsUnavailable(e)
  }
}

export async function previewUpload(rows: UploadRow[], signal?: AbortSignal): Promise<UploadPreview> {
  try {
    return (await db().post<UploadPreview>('/corrected-routes/upload/preview', { rows }, { signal })).data
  } catch (e) {
    return notFoundAsUnavailable(e)
  }
}

export async function applyUpload(rows: UploadRow[], skipErrors: boolean): Promise<UploadResult> {
  try {
    return (await db().post<UploadResult>('/corrected-routes/upload', { rows, skip_errors: skipErrors })).data
  } catch (e) {
    return notFoundAsUnavailable(e)
  }
}

export function describeLedgerError(e: unknown): string {
  if (e instanceof LedgerUnavailableError) return e.message
  if (axios.isAxiosError(e) && e.response?.status === 422) {
    const d = (e.response.data as { detail?: unknown })?.detail
    if (d && typeof d === 'object' && 'message' in d) return String((d as { message: unknown }).message)
    if (Array.isArray(d)) return `The server rejected the data: ${d.slice(0, 3).map((x) => (x as { msg?: string }).msg).join('; ')}`
  }
  if (e instanceof Error && !axios.isAxiosError(e)) return e.message
  return describeDbError(e)
}

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? NaN : Number(v))

/** Groups stop rows into routes, ordered by stop_sequence; drops rows without usable coordinates. */
export function groupLedger(rows: CorrectedStopRow[]): LedgerRoute[] {
  const byRoute = new Map<number, CorrectedStopRow[]>()
  for (const r of rows) {
    const id = Number(r.route_id)
    const g = byRoute.get(id) ?? []
    g.push(r)
    byRoute.set(id, g)
  }
  const out: LedgerRoute[] = []
  for (const [routeId, rs] of byRoute) {
    rs.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence))
    const head = rs[0]
    const stops: LedgerStop[] = []
    for (const r of rs) {
      const from = { lat: num(r.latitude), lon: num(r.longitude) }
      if (!Number.isFinite(from.lat) || !Number.isFinite(from.lon)) continue
      const cl = num(r.corrected_latitude), cn = num(r.corrected_longitude)
      const to = Number.isFinite(cl) && Number.isFinite(cn) ? { lat: cl, lon: cn } : null
      stops.push({
        routeId,
        seq: Number(r.stop_sequence),
        locationId: String(r.location_id),
        name: r.location_name?.trim() || `Stop ${r.location_id}`,
        from,
        to,
        distance: to ? haversine(from, to) : 0,
      })
    }
    const moved = stops.filter((s) => s.to)
    out.push({
      key: String(routeId),
      districtId: head.district_id === null || head.district_id === undefined ? null : Number(head.district_id),
      districtName: head.district_name ?? null,
      routeId,
      routeName: head.route_name?.trim() || `Route ${routeId}`,
      stops,
      moved: [...moved].sort((a, b) => b.distance - a.distance),
      maxShift: moved.reduce((m, s) => Math.max(m, s.distance), 0),
      totalShift: moved.reduce((m, s) => m + s.distance, 0),
    })
  }
  return out.sort((a, b) => a.routeId - b.routeId)
}

/** Key of a stop inside a plot. The location is part of it, so a route that repeats a stop_sequence still gets distinct keys. */
export const stopKey = (s: Pick<LedgerStop, 'routeId' | 'seq' | 'locationId'>) => `${s.routeId}:${s.seq}:${s.locationId}`
