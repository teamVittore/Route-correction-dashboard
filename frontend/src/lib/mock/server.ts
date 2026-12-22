/**
 * In-browser mock of the Route Correction API. Plugged into axios as a custom adapter,
 * so the app's real API client code runs unchanged in mock mode.
 */
import Papa from 'papaparse'
import { AxiosError, AxiosHeaders, CanceledError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { parseRoutesCsv, POS } from '../csv'
import { checkOrder, detectAnomalies, type MockStop } from './engine'
import { haversine, type LatLon } from '../geo'
import { encodePolyline } from '../polyline'
import { buildSampleCorrectedRows } from './sampleData'

export type MockScenario = 'normal' | 'expired-token' | 'gemini-rejected' | 'no-trips' | 'gateway-timeout' | 'rate-limited'

let fixCalls = 0

export const mockSettings = {
  scenario: 'normal' as MockScenario,
  /** Routes processed per /fix-stops call before the simulated rate limit stops the run. */
  routesPerCall: 5,
  /** Simulated Gemini latency per route, ms. */
  msPerRoute: 420,
}

const CHUNK_ERROR = "['429 Resource exhausted: Gemini rate limit reached (simulated)']"

export type MockFixResult = {
  csv: string
  done: boolean
  lastProcessed: number
  continueFrom: number
  response: string
  routesInRun: number
}

/** Pure processing step, shared by the adapter and unit tests. */
export function runMockFixStops(text: string, count: number): MockFixResult {
  const ds = parseRoutesCsv(text)
  if (!Number.isInteger(count) || count < 0 || count >= ds.routes.length) {
    throw Object.assign(new Error(`count ${count} is beyond the ${ds.routes.length} routes in the file`), { status: 400 })
  }
  const coords = new Map<string, { lat: number; lon: number }>()
  for (const [id, s] of ds.stops) coords.set(id, { lat: s.lat, lon: s.lon })
  const fixed = new Map<string, { lat: number; lon: number }>()

  const end = Math.min(ds.routes.length, count + mockSettings.routesPerCall)
  for (let r = count; r < end; r++) {
    const route = ds.routes[r]
    const stops: MockStop[] = route.stops.map((s) => ({ id: s.locationId, name: s.name, ...coords.get(s.locationId)! }))
    for (const f of detectAnomalies(stops)) {
      const id = stops[f.index].id
      coords.set(id, f.fix)
      fixed.set(id, f.fix)
    }
  }

  const rows = ds.rows.map((row) => {
    const f = fixed.get(row[POS.locationId]?.trim())
    if (!f) return row
    const out = [...row]
    out[ds.col.lat] = f.lat.toFixed(7)
    out[ds.col.lon] = f.lon.toFixed(7)
    return out
  })
  const csv = Papa.unparse({ fields: ds.fields, data: rows }, { newline: '\r\n' })
  const done = end >= ds.routes.length
  const last = end - 1
  return {
    csv,
    done,
    lastProcessed: last,
    continueFrom: last + 1,
    routesInRun: end - count,
    response: done
      ? 'CSV UPDATED SUCCESSFULLY'
      : `csv updated till ${last}...continue with route count as ${last + 1}\nThe error that occured is ${CHUNK_ERROR}\n`,
  }
}

const jobs = new Map<string, { csv: string; createdAt: number }>()

function newJobId(): string {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

function wait(ms: number, signal?: AbortSignal | { aborted?: boolean }) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new CanceledError())
    const t = setTimeout(resolve, ms)
    if (signal && 'addEventListener' in signal) {
      ;(signal as AbortSignal).addEventListener('abort', () => { clearTimeout(t); reject(new CanceledError()) }, { once: true })
    }
  })
}

function respond(config: InternalAxiosRequestConfig, status: number, data: unknown, headers: Record<string, string> = {}): AxiosResponse {
  const response: AxiosResponse = {
    data, status, statusText: String(status),
    headers: new AxiosHeaders({ 'content-type': 'application/json', ...headers }),
    config, request: {},
  }
  if (status >= 400) {
    throw new AxiosError(
      `Request failed with status code ${status}`,
      status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
      config, {}, response,
    )
  }
  return response
}

const fail = (config: InternalAxiosRequestConfig, status: number, detail: string) => respond(config, status, { detail })

export const mockAdapter: AxiosAdapter = async (config) => {
  const url = config.url ?? ''
  const method = (config.method ?? 'get').toLowerCase()
  const token = config.headers?.get?.('token') ?? (config.headers as Record<string, unknown> | undefined)?.token
  await wait(250, config.signal)

  if (!token) return fail(config, 422, 'Missing token header')
  if (mockSettings.scenario === 'expired-token') return fail(config, 401, 'Token expired')

  if (method === 'post' && url.endsWith('/fix-stops')) {
    const form = config.data as FormData
    const file = form?.get?.('file')
    const countRaw = form?.get?.('count')
    const apiKey = String(form?.get?.('api_key') ?? '')
    if (!(file instanceof Blob)) return fail(config, 422, 'file: field required')
    const count = Number(countRaw)
    if (countRaw === null || !Number.isInteger(count)) return fail(config, 422, 'count: value is not a valid integer')
    if (!apiKey.trim() || apiKey.length > 512) return fail(config, 400, 'api_key is empty or too long')
    if (mockSettings.scenario === 'gemini-rejected') {
      await wait(800, config.signal)
      return fail(config, 502, 'Upstream processing failed (ClientError)')
    }
    if (mockSettings.scenario === 'gateway-timeout' && fixCalls++ % 2 === 0) {
      await wait(400, config.signal)
      return fail(config, 504, '504 Gateway Time-out (simulated)')
    }
    if (mockSettings.scenario === 'rate-limited' && fixCalls++ % 2 === 0) {
      // What the real server returns when Gemini's free tier quota is hit: 200, no progress, a 429 note.
      const jobId = newJobId()
      jobs.set(jobId, { csv: await file.text(), createdAt: Date.now() })
      return respond(config, 200, {
        response: "csv updated till 0...continue with route count as 0\nThe error that occured is ['429 You exceeded your current quota. * Quota exceeded for metric: generate_content_free_tier_requests, limit: 5, model: gemini-3.6-flash. Please retry in 0.5s. (simulated)']\n",
        next_route_count: 0,
        job_id: jobId,
        download_endpoint: `/api/route-correction/download/${jobId}`,
      })
    }
    let result: MockFixResult
    try {
      result = runMockFixStops(await file.text(), count)
    } catch (e) {
      const status = (e as { status?: number }).status ?? 400
      return fail(config, status, (e as Error).message)
    }
    await wait(result.routesInRun * mockSettings.msPerRoute, config.signal)
    const jobId = newJobId()
    jobs.set(jobId, { csv: result.csv, createdAt: Date.now() })
    return respond(config, 200, {
      response: result.response,
      next_route_count: result.lastProcessed,
      job_id: jobId,
      download_endpoint: `/api/route-correction/download/${jobId}`,
    })
  }

  const dl = url.match(/\/download\/([^/?#]+)$/)
  if (method === 'get' && dl) {
    const id = dl[1]
    if (!/^[0-9a-f]{32}$/.test(id)) return fail(config, 400, 'Invalid job_id')
    const job = jobs.get(id)
    if (!job || Date.now() - job.createdAt > 24 * 3600 * 1000) return fail(config, 404, 'File not found or expired')
    return respond(config, 200, new Blob([job.csv], { type: 'text/csv' }), {
      'content-type': 'text/csv',
      'content-disposition': 'attachment; filename="processed_file.csv"',
    })
  }

  if (method === 'post' && url.endsWith('/route-order')) {
    let body: { route_id?: unknown; stops?: unknown; api_key?: unknown }
    try {
      body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
    } catch {
      return fail(config, 400, 'Invalid request body')
    }
    const stopsObj = body?.stops as Record<string, [number, number, string, number]> | undefined
    if (!Number.isInteger(body?.route_id) || !stopsObj || typeof stopsObj !== 'object' || !Object.keys(stopsObj).length || typeof body.api_key !== 'string' || !body.api_key.trim()) {
      return fail(config, 400, 'Invalid request body')
    }
    if (mockSettings.scenario === 'gemini-rejected') return fail(config, 502, 'Upstream processing failed (ClientError)')
    if (mockSettings.scenario === 'no-trips') return fail(config, 404, 'No completed trips for this route')
    const entries = Object.keys(stopsObj).map(Number).sort((a, b) => a - b).map((k) => stopsObj[String(k)])
    if (entries.length < 3) return fail(config, 422, 'Not enough GPS trip data to validate the route')
    await wait(900 + entries.length * 60, config.signal)
    const verdict = checkOrder(entries.map(([lat, lon, name, id]) => ({ lat, lon, name, id: String(id) })))
    return respond(config, 200, {
      route_sequence_error: verdict.error ? 'yes' : 'no',
      reasons: verdict.reasons,
      suggested_order: verdict.suggested,
    })
  }

  if (method === 'get' && /\/potential-stops(\/|\?|$)/.test(url)) {
    return mockNewStops(config, url)
  }

  return fail(config, 404, 'Not found')
}

const MOCK_PLACES = ['Market Junction', 'Temple Gate', 'School Stop', 'Bridge Corner', 'Church Road', 'Panchayat Office', 'Bus Shelter', 'Hospital Gate']

/**
 * Simulated /potential-stops: on some longer gaps between consecutive official stops (chosen
 * from the route id, so a route always gives the same answer) the "buses" stop part-way.
 */
export function mockPotentialStops(
  routeId: number,
  routeName: string,
  stops: { lat: number; lon: number; name: string; locationId: string }[],
  opts: { tripCount: number; stopDistanceM: number; withNames: boolean },
) {
  const found = []
  let chainage = 0
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1]
    const gap = haversine(a, b)
    if (gap / 2 > opts.stopDistanceM && (routeId * 7 + i * 3) % 4 === 0) {
      const t = 0.45 + ((routeId + i) % 3) * 0.05
      const lat = a.lat + (b.lat - a.lat) * t + 0.00018, lon = a.lon + (b.lon - a.lon) * t - 0.00012
      const near = t < 0.5 ? a : b
      const names = opts.withNames ? [MOCK_PLACES[(routeId + i) % MOCK_PLACES.length], MOCK_PLACES[(routeId + i + 3) % MOCK_PLACES.length]] : []
      found.push({
        latitude: Number(lat.toFixed(7)),
        longitude: Number(lon.toFixed(7)),
        merged_points: 1 + (i % 2),
        nearest_official_stop: { location_id: Number(near.locationId) || 0, name: near.name, index: t < 0.5 ? i : i + 1, distance_m: Math.round(haversine(near, { lat, lon }) * 10) / 10 },
        offset_from_route_m: 24.5,
        chainage_m: Math.round(chainage + gap * t),
        place_name: names[0] ?? null,
        nearby_places: names,
      })
    }
    chainage += gap
  }
  const trips = Math.min(opts.tripCount, 12)
  return {
    route_id: routeId,
    route_name: routeName,
    trips_requested: opts.tripCount,
    trips_used: trips,
    official_stop_count: stops.length,
    candidate_count: stops.length + found.length + 2,
    potential_stops: found,
  }
}

/* ---------- New stops: route list, route detail, Firebase trails, scan ---------- */

type MockNsStop = { index: number; location_id: number; name: string; latitude: number; longitude: number; corrected: boolean; original_latitude: number; original_longitude: number }
type MockNsRoute = { id: number; name: string; districtId: number; districtName: string; stops: MockNsStop[]; tripCount: number }

let nsRoutes: MockNsRoute[] | null = null
/** Sample routes with corrected stops (route_stop_corrections), as the server would list them. */
function mockNsRoutes(): MockNsRoute[] {
  if (nsRoutes) return nsRoutes
  const by = new Map<number, MockNsRoute>()
  for (const r of buildSampleCorrectedRows()) {
    const route = by.get(r.route_id) ?? { id: r.route_id, name: r.route_name, districtId: r.district_id, districtName: r.district_name, stops: [], tripCount: 6 + (r.route_id % 7) * 3 }
    const moved = r.corrected_latitude !== null && r.corrected_longitude !== null
    route.stops.push({
      index: r.stop_sequence, location_id: r.location_id, name: r.location_name,
      latitude: moved ? r.corrected_latitude! : r.latitude, longitude: moved ? r.corrected_longitude! : r.longitude,
      corrected: moved, original_latitude: r.latitude, original_longitude: r.longitude,
    })
    by.set(r.route_id, route)
  }
  return (nsRoutes = [...by.values()])
}

const isoDay = (daysBack: number) => {
  const d = new Date(); d.setDate(d.getDate() - daysBack)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Completed trips of the last trip days: 2–3 a day, newest first. Ids encode route, day and run. */
function mockTrips(route: MockNsRoute) {
  const trips = []
  const days = Math.min(12, Math.ceil(route.tripCount / 2.5))
  for (let d = 1; d <= days; d++) {
    const runs = (route.id + d) % 3 === 0 ? 3 : 2
    for (let k = 0; k < runs; k++) {
      const date = isoDay(d)
      const h = 7 + k * 4 + (d % 2)
      trips.push({
        trip_id: route.id * 10_000 + d * 10 + k,
        trip_date: date,
        bus_number: `KL 02 ${String.fromCharCode(65 + (route.id % 26))} ${1000 + ((route.id * 7 + k) % 9000)}`,
        start_time: `${date}T${String(h).padStart(2, '0')}:0${k}:00+05:30`,
        end_time: `${date}T${String(h + 1).padStart(2, '0')}:1${k}:00+05:30`,
      })
    }
  }
  return trips
}

/** Small deterministic PRNG, so a trip always gets the same trail. */
function rng(seed: number) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** A GPS trail along the stops: a ping every ~120 m, dwell clusters at stops and at the "new" stops. */
function mockTrail(route: MockNsRoute, tripId: number): LatLon[] {
  const rand = rng(tripId)
  // Every 7th trip recorded no GPS, like a phone that was off.
  if (tripId % 7 === 3) return []
  const stops = route.stops.map((s) => ({ lat: s.latitude, lon: s.longitude }))
  const extra = mockPotentialStops(route.id, route.name, route.stops.map((s) => ({ lat: s.latitude, lon: s.longitude, name: s.name, locationId: String(s.location_id) })), { tripCount: 20, stopDistanceM: 400, withNames: false }).potential_stops
  const jitter = (p: LatLon, m: number): LatLon => ({ lat: p.lat + (rand() - 0.5) * m / 111_000, lon: p.lon + (rand() - 0.5) * m / 109_000 })
  const out: LatLon[] = []
  const dwell = (p: LatLon, n: number) => { for (let i = 0; i < n; i++) out.push(jitter(p, 14)) }
  for (let i = 0; i < stops.length; i++) {
    dwell(stops[i], 4 + Math.floor(rand() * 4))
    const b = stops[i + 1]
    if (!b) break
    const a = stops[i]
    const steps = Math.max(2, Math.round(haversine(a, b) / 120))
    const stopAt = extra.find((p) => p.nearest_official_stop.index === i || p.nearest_official_stop.index === i + 1)
    for (let k = 1; k < steps; k++) {
      const t = k / steps
      const p = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t }
      out.push(jitter(p, 18))
      if (stopAt && Math.abs(haversine(p, { lat: stopAt.latitude, lon: stopAt.longitude })) < 70 && rand() > 0.25) dwell({ lat: stopAt.latitude, lon: stopAt.longitude }, 5)
    }
  }
  return out
}

async function mockNewStops(config: InternalAxiosRequestConfig, url: string): Promise<AxiosResponse> {
  const p = (config.params ?? {}) as Record<string, unknown>
  const routes = mockNsRoutes()

  if (/\/potential-stops\/routes(\?|$)/.test(url)) {
    await wait(350, config.signal)
    const min = Number(p.min_trips ?? 2)
    return respond(config, 200, routes.filter((r) => r.tripCount >= min).map((r) => {
      const trips = mockTrips(r)
      return {
        district_id: r.districtId, district_name: r.districtName, route_id: r.id, route_name: r.name,
        stop_count: r.stops.length, corrected_count: r.stops.filter((s) => s.corrected).length,
        trip_count: r.tripCount, trip_days: new Set(trips.map((t) => t.trip_date)).size, last_trip_date: trips[0]?.trip_date ?? null,
      }
    }))
  }

  const detailMatch = /\/potential-stops\/routes\/(\d+)/.exec(url)
  if (detailMatch) {
    const route = routes.find((r) => r.id === Number(detailMatch[1]))
    if (!route) return fail(config, 404, `Route not found for route_id=${detailMatch[1]}`)
    await wait(300, config.signal)
    return respond(config, 200, {
      route_id: route.id, route_name: route.name, district_id: route.districtId, district_name: route.districtName,
      stops_source: 'corrected', stops: route.stops,
      encoded_route: encodePolyline(route.stops.map((s) => ({ lat: s.latitude, lon: s.longitude }))),
      trips: mockTrips(route),
    })
  }

  const routeId = Number(p.route_id)
  if (!Number.isInteger(routeId)) return fail(config, 422, 'route_id: value is not a valid integer')
  if (mockSettings.scenario === 'no-trips') return fail(config, 404, `No completed trips found for route_id=${routeId}`)
  const route = routes.find((r) => r.id === routeId)
  if (!route) return fail(config, 404, `Route not found for route_id=${routeId}`)
  const all = mockTrips(route)
  const askedIds = String(p.trip_ids ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  const unknown = askedIds.filter((id) => !all.some((t) => t.trip_id === id))
  if (unknown.length) return fail(config, 404, `Not completed trips of route_id=${routeId}: ${unknown.join(', ')}`)

  if (/\/potential-stops\/trails/.test(url)) {
    if (!askedIds.length) return fail(config, 400, 'trip_ids is required')
    await wait(400 + askedIds.length * 60, config.signal)
    return respond(config, 200, {
      route_id: routeId,
      trails: all.filter((t) => askedIds.includes(t.trip_id)).map((t) => {
        const pts = mockTrail(route, t.trip_id)
        return { ...t, point_count: pts.length, first_at: pts.length ? t.start_time : null, last_at: pts.length ? t.end_time : null, path: encodePolyline(pts) }
      }),
    })
  }

  // The scan: the given trips, or the first trip of each of the latest trip_count days.
  const firstPerDay = all.filter((t, i) => i === 0 || all[i - 1].trip_date !== t.trip_date)
  const used = askedIds.length ? all.filter((t) => askedIds.includes(t.trip_id)) : firstPerDay.slice(0, Number(p.trip_count ?? 20))
  const stops = route.stops.map((s) => ({ lat: s.latitude, lon: s.longitude, name: s.name, locationId: String(s.location_id) }))
  await wait(700 + route.stops.length * 40, config.signal)
  const result = mockPotentialStops(routeId, route.name, stops, {
    tripCount: used.length,
    stopDistanceM: Number(p.stop_distance_m ?? 400),
    withNames: String(p.with_names ?? 'true') !== 'false',
  })
  return respond(config, 200, {
    ...result,
    stops_source: 'corrected',
    trips_requested: used.length,
    trips_used: used.filter((t) => mockTrail(route, t.trip_id).length >= 10).length,
    trip_ids: used.map((t) => t.trip_id),
    stops: route.stops,
  })
}
