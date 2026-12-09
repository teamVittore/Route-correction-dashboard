import axios from 'axios'
import { API_PREFIX } from './client'
import { useSession } from '../../store/session'
import { isGateRejection } from '../../store/auth'

/**
 * Read-only route/stop export from the internal server's database
 * (GET /districts, /routes, /route-stops). Always hits the real server, never the mock:
 * in dev the Vite proxy forwards /api and adds JWT_TOKEN from .env.
 */
export type District = { id: number; name: string }
export type RouteSummary = { route_id: number; route_name: string | null; stop_count: number }

export function db() {
  const s = useSession.getState()
  const instance = axios.create({ baseURL: s.baseUrl.replace(/\/+$/, '') + API_PREFIX, timeout: 120_000 })
  if (s.token) instance.defaults.headers.common.token = s.token
  return instance
}

export async function fetchDistricts(signal?: AbortSignal): Promise<District[]> {
  return (await db().get<District[]>('/districts', { signal })).data
}

export async function fetchRoutes(districtId: number, signal?: AbortSignal): Promise<RouteSummary[]> {
  return (await db().get<RouteSummary[]>('/routes', { params: { district_id: districtId }, signal })).data
}

/** The server accepts at most this many route_ids per request. */
const MAX_ROUTE_IDS = 500

/**
 * CSV in the layout /fix-stops expects; ready for parseRoutesCsv. No ids = the whole district.
 * More than 500 ids are fetched in chunks and joined under one header.
 */
export async function fetchRouteStopsCsv(districtId: number, routeIds: number[], signal?: AbortSignal): Promise<string> {
  const get = async (ids: number[]) => {
    const params: Record<string, string | number> = { district_id: districtId, format: 'csv' }
    if (ids.length) params.route_ids = ids.join(',')
    return (await db().get<string>('/route-stops', { params, signal, responseType: 'text' })).data
  }
  if (routeIds.length <= MAX_ROUTE_IDS) return get(routeIds)
  const parts: string[] = []
  for (let i = 0; i < routeIds.length; i += MAX_ROUTE_IDS) parts.push(await get(routeIds.slice(i, i + MAX_ROUTE_IDS)))
  // Every chunk repeats the header row: keep it from the first chunk only.
  const lines = parts.flatMap((csv, i) => csv.split(/\r?\n/).filter((l) => l.trim() !== '').slice(i === 0 ? 0 : 1))
  return lines.join('\n')
}

export function describeDbError(e: unknown): string {
  if (axios.isCancel(e)) return ''
  if (axios.isAxiosError(e)) {
    const st = e.response?.status
    if (!e.response) return 'Could not reach the internal server. Is it running on http://127.0.0.1:8000?'
    if (st === 401 && isGateRejection(e.response.data)) return 'Your dashboard session ended. Reload the page and sign in again.'
    if (st === 401 || st === 422) return 'The server rejected the token. Check JWT_TOKEN in frontend/.env (restart npm run dev after changing it).'
    if (st === 404) return 'The route-correction endpoints were not found on the server. Restart it so it picks up the new router.'
    if (st && st >= 500) return 'The server or proxy failed. Make sure the internal server is running on http://127.0.0.1:8000, then retry.'
    const detail = (e.response.data as { detail?: unknown })?.detail
    return typeof detail === 'string' ? detail : `Request failed (${st}).`
  }
  return 'Something went wrong while loading from the database.'
}
