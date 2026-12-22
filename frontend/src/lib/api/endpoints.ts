import type { AxiosInstance } from 'axios'
import { API_PREFIX } from './client'

export type FixStopsResponse = {
  response: string
  next_route_count: number
  job_id: string
  download_endpoint: string
}

export type RouteOrderResponse = {
  route_sequence_error: 'yes' | 'no'
  reasons: string
  suggested_order: number[]
}

/** GET /potential-stops: places buses dwell at that are not official stops. */
export type PotentialStop = {
  latitude: number
  longitude: number
  merged_points: number
  nearest_official_stop: { location_id: number; name: string | null; index: number; distance_m: number }
  offset_from_route_m: number
  chainage_m: number
  place_name: string | null
  nearby_places: string[]
}

/** A stop of the scanned route: its corrected position (route_stop_corrections) when it has one. */
export type ScanStop = {
  index: number
  location_id: number
  name: string | null
  latitude: number
  longitude: number
  corrected: boolean
  original_latitude: number
  original_longitude: number
}

export type StopsSource = 'corrected' | 'official'

export type PotentialStopsResponse = {
  route_id: number
  route_name: string | null
  stops_source: StopsSource
  trips_requested: number
  trips_used: number
  trip_ids: number[]
  official_stop_count: number
  candidate_count: number
  stops: ScanStop[]
  potential_stops: PotentialStop[]
}

export type PotentialStopsOptions = {
  tripCount: number
  stopDistanceM: number
  routeOffsetM: number
  withNames: boolean
}

/** GET /potential-stops/routes: routes with corrected stops and enough completed trips. */
export type ScanRoute = {
  district_id: number | null
  district_name: string | null
  route_id: number
  route_name: string | null
  stop_count: number
  corrected_count: number
  trip_count: number
  trip_days: number
  last_trip_date: string | null
}

export type RouteTrip = {
  trip_id: number
  trip_date: string
  bus_number: string | null
  start_time: string | null
  end_time: string | null
}

/** GET /potential-stops/routes/{id}: stops, plotted line and recent completed trips. */
export type ScanRouteDetail = {
  route_id: number
  route_name: string | null
  district_id: number | null
  district_name: string | null
  stops_source: StopsSource
  stops: ScanStop[]
  encoded_route: string | null
  trips: RouteTrip[]
}

/** GET /potential-stops/trails: one Firebase GPS trail per trip. */
export type Trail = RouteTrip & {
  point_count: number
  first_at: string | null
  last_at: string | null
  /** Encoded polyline, precision 5; '' when the trip recorded no GPS. */
  path: string
}

/** Most trips per /potential-stops/trails or per scan with trip_ids. */
export const MAX_TRAIL_TRIPS = 30

export type RouteOrderStops = Record<string, [number, number, string, number | string]>

export async function fixStops(
  api: AxiosInstance,
  args: { file: Blob; fileName: string; count: number; apiKey: string },
  signal?: AbortSignal,
): Promise<FixStopsResponse> {
  const form = new FormData()
  form.append('file', args.file, args.fileName)
  form.append('count', String(args.count))
  form.append('api_key', args.apiKey)
  const { data } = await api.post<FixStopsResponse>('/fix-stops', form, { signal })
  return data
}

/** Accepts a job id or the download_endpoint path returned by /fix-stops. */
export async function downloadJob(api: AxiosInstance, jobIdOrPath: string, signal?: AbortSignal): Promise<Blob> {
  const path = jobIdOrPath.startsWith(API_PREFIX) ? jobIdOrPath.slice(API_PREFIX.length) : `/download/${jobIdOrPath}`
  const { data } = await api.get<Blob>(path, { responseType: 'blob', signal })
  return data
}

export async function routeOrder(
  api: AxiosInstance,
  args: { routeId: number; stops: RouteOrderStops; apiKey: string },
  signal?: AbortSignal,
): Promise<RouteOrderResponse> {
  const { data } = await api.post<RouteOrderResponse>(
    '/route-order',
    { route_id: args.routeId, stops: args.stops, api_key: args.apiKey },
    { signal },
  )
  return data
}

export async function potentialStops(
  api: AxiosInstance,
  args: { routeId: number; tripIds?: number[] } & PotentialStopsOptions,
  signal?: AbortSignal,
): Promise<PotentialStopsResponse> {
  const { data } = await api.get<PotentialStopsResponse>('/potential-stops', {
    params: {
      route_id: args.routeId,
      trip_count: args.tripCount,
      ...(args.tripIds?.length ? { trip_ids: args.tripIds.join(',') } : {}),
      stop_distance_m: args.stopDistanceM,
      route_offset_m: args.routeOffsetM,
      with_names: args.withNames,
    },
    signal,
  })
  return data
}

export async function scanRoutes(api: AxiosInstance, signal?: AbortSignal): Promise<ScanRoute[]> {
  const { data } = await api.get<ScanRoute[]>('/potential-stops/routes', { params: { min_trips: 2 }, signal })
  return data
}

export async function scanRouteDetail(api: AxiosInstance, routeId: number, signal?: AbortSignal): Promise<ScanRouteDetail> {
  const { data } = await api.get<ScanRouteDetail>(`/potential-stops/routes/${routeId}`, { params: { days: 30 }, signal })
  return data
}

export async function fetchTrails(api: AxiosInstance, routeId: number, tripIds: number[], signal?: AbortSignal): Promise<Trail[]> {
  const out: Trail[] = []
  for (let i = 0; i < tripIds.length; i += MAX_TRAIL_TRIPS) {
    const { data } = await api.get<{ route_id: number; trails: Trail[] }>('/potential-stops/trails', {
      params: { route_id: routeId, trip_ids: tripIds.slice(i, i + MAX_TRAIL_TRIPS).join(',') },
      signal,
    })
    out.push(...data.trails)
  }
  return out
}

/** Gemini rate-limit / quota errors (HTTP 429, RESOURCE_EXHAUSTED). */
export function isRateLimit(err: string | null): boolean {
  return !!err && /\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(err)
}

/** Seconds Google asks us to wait ("Please retry in 17.56s" / "seconds: 17"), if stated. */
export function retryAfterSeconds(err: string | null): number | null {
  const m = err?.match(/retry in\s*([\d.]+)\s*s/i) ?? err?.match(/seconds:\s*(\d+)/i)
  return m ? Math.ceil(Number(m[1])) : null
}

/** One readable line instead of the raw server/Gemini error dump. */
export function summarizeServerError(err: string | null): string | null {
  if (!err) return null
  if (isRateLimit(err)) {
    const perMin = err.match(/quota_value:\s*(\d+)/i)?.[1] ?? err.match(/limit:\s*(\d+)/i)?.[1]
    const model = err.match(/model:\s*([\w-]+(?:\.[\w-]+)*)/i)?.[1]
    const details = [
      /free.?tier/i.test(err) ? 'free tier' : '',
      perMin ? `${perMin} requests/minute` : '',
    ].filter(Boolean).join(': ')
    const parts = [details, model ? `for ${model}` : ''].filter(Boolean).join(' ')
    return `Gemini rate limit reached${parts ? ` (${parts})` : ''}`
  }
  const first = err.split(/(?<=\.)\s|\n/)[0]
  return first.length > 220 ? first.slice(0, 217) + '…' : first
}

/** Parse the /fix-stops status message. */
export function parseFixResponse(r: FixStopsResponse): { done: boolean; continueFrom: number | null; error: string | null } {
  const done = /CSV UPDATED SUCCESSFULLY/i.test(r.response)
  const m = r.response.match(/continue with route count as\s*(\d+)/i)
  const err = r.response.match(/The error that occured is\s*([\s\S]*?)\s*$/i)?.[1]?.trim() ?? null
  return {
    done,
    continueFrom: m ? Number(m[1]) : done ? null : r.next_route_count + 1,
    error: err && err !== '[]' ? err.replace(/^\[|\]$/g, '').replace(/^['"]|['"]$/g, '') : null,
  }
}
