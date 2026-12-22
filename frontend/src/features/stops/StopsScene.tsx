import { useEffect, useMemo, useRef } from 'react'
import { Popup, type MapMouseEvent } from 'maplibre-gl'
import { useMap } from '../../map/MapProvider'
import { setSource } from '../../map/layers'
import { fitPoints } from '../../map/camera'
import { useUi } from '../../store/ui'
import { DAY_COLORS, groupByDay, usePotential } from '../../store/potential'
import { decodePolyline } from '../../lib/polyline'
import type { LatLon } from '../../lib/geo'
import type { Trail } from '../../lib/api/endpoints'
import { useSelectedStops, fmtDay, fmtTime } from './shared'

type FC = GeoJSON.FeatureCollection
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features })
const EMPTY = fc([])
const lineOf = (ps: LatLon[], props: Record<string, unknown>): GeoJSON.Feature => ({
  type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: ps.map((p) => [p.lon, p.lat]) },
})

/** Decoded trail paths, cached by trip (a trail never changes). */
const pathCache = new Map<number, LatLon[]>()
export function trailPoints(t: Trail): LatLon[] {
  let pts = pathCache.get(t.trip_id)
  if (!pts) {
    try { pts = t.path ? decodePolyline(t.path) : [] } catch { pts = [] }
    pathCache.set(t.trip_id, pts)
  }
  return pts
}

/** Colour of each shown trip: one Firebase orange per trip day. */
export function useTrailColors(): Map<number, string> {
  const shown = usePotential((s) => s.trails.shown)
  const cache = usePotential((s) => s.trailCache)
  return useMemo(() => {
    const trips = shown.map((id) => cache[id]).filter(Boolean)
    const m = new Map<number, string>()
    groupByDay(trips).forEach((d, i) => d.trips.forEach((t) => m.set(t.trip_id, DAY_COLORS[i % DAY_COLORS.length])))
    return m
  }, [shown, cache])
}

/** Map layers for New stops: the route's plotted line, Firebase trails and a trail's pings. */
export function StopsScene() {
  const { map, styleVersion } = useMap()
  const active = useUi((s) => s.mode === 'stops' && s.screen === 'workspace')
  const fitNonce = useUi((s) => s.fitNonce)
  const selectedId = usePotential((s) => s.selectedId)
  const detail = usePotential((s) => (s.selectedId ? s.details[s.selectedId] : undefined))
  const trails = usePotential((s) => s.trails)
  const cache = usePotential((s) => s.trailCache)
  const stops = useSelectedStops()
  const colors = useTrailColors()

  const visible = useMemo(
    () => (active && trails.routeId === selectedId ? trails.shown.filter((id) => !trails.hidden.includes(id)).map((id) => cache[id]).filter(Boolean) : []),
    [active, trails, selectedId, cache],
  )

  const data = useMemo(() => {
    if (!active || !stops.length) return { route: EMPTY, trails: EMPTY, pings: EMPTY }
    const encoded = detail?.status === 'ready' ? detail.data.encoded_route : null
    let road: LatLon[] = []
    try { road = encoded ? decodePolyline(encoded) : [] } catch { road = [] }
    const straight = road.length < 2
    const route = fc([lineOf(straight ? stops : road, { straight, muted: visible.length > 0 })])
    const focus = trails.focused
    const trailFs = visible.map((t) => lineOf(trailPoints(t), {
      tripId: t.trip_id,
      color: colors.get(t.trip_id) ?? DAY_COLORS[0],
      focus: focus === t.trip_id,
      dim: focus !== null && focus !== t.trip_id,
      label: `${fmtDay(t.trip_date)} · ${fmtTime(t.start_time)}–${fmtTime(t.end_time)}${t.bus_number ? ` · ${t.bus_number}` : ''} · ${t.point_count} pings`,
    }))
    const focusedTrail = visible.find((t) => t.trip_id === focus)
    const pings = focusedTrail
      ? fc(trailPoints(focusedTrail).map((p) => ({ type: 'Feature', properties: { color: colors.get(focusedTrail.trip_id) ?? DAY_COLORS[0] }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })))
      : EMPTY
    return { route, trails: fc(trailFs), pings }
  }, [active, stops, detail, visible, trails.focused, colors])

  useEffect(() => {
    if (!map || !map.getSource('ns-route')) return
    setSource(map, 'ns-route', data.route)
    setSource(map, 'ns-trails', data.trails)
    setSource(map, 'ns-pings', data.pings)
  }, [map, styleVersion, data])

  // Camera: frame the route when it opens, the trails when they arrive, a trail when it is highlighted.
  const lastFit = useRef('')
  const trailKey = visible.map((t) => t.trip_id).join(',')
  useEffect(() => {
    if (!map || !active || !stops.length) { lastFit.current = ''; return }
    let key = `route:${selectedId}`
    let points: LatLon[] = stops
    let maxZoom = 14
    const focusedTrail = visible.find((t) => t.trip_id === trails.focused)
    if (focusedTrail && trailPoints(focusedTrail).length) {
      key = `trail:${focusedTrail.trip_id}`
      points = trailPoints(focusedTrail)
      maxZoom = 15
    } else if (visible.length && trails.status === 'ready') {
      key = `trails:${trailKey}`
      points = [...stops, ...visible.flatMap(trailPoints)]
    }
    key += `:${fitNonce}`
    if (key === lastFit.current) return
    lastFit.current = key
    fitPoints(map, points, { maxZoom })
  }, [map, active, stops, selectedId, trailKey, trails.focused, trails.status, fitNonce]) // eslint-disable-line react-hooks/exhaustive-deps

  // Hover a trail for its day, time and bus; click to highlight it.
  useEffect(() => {
    if (!map || !active) return
    const popup = new Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'map-tip' })
    const hit = (e: MapMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas() || !map.getLayer('ns-trails')) return undefined
      return map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ['ns-trails'] })[0]
    }
    const onMove = (e: MapMouseEvent) => {
      const f = hit(e)
      if (!f) { popup.remove(); return }
      map.getCanvas().style.cursor = 'pointer'
      const el = document.createElement('span')
      el.textContent = String((f.properties as Record<string, unknown>).label ?? '')
      popup.setLngLat(e.lngLat).setDOMContent(el).addTo(map)
    }
    const onClick = (e: MapMouseEvent) => {
      const f = hit(e)
      if (!f) return
      const id = Number((f.properties as Record<string, unknown>).tripId)
      const s = usePotential.getState()
      s.focusTrail(s.trails.focused === id ? null : id)
    }
    const onLeave = () => popup.remove()
    map.on('mousemove', onMove)
    map.on('click', onClick)
    map.on('mouseout', onLeave)
    return () => {
      map.off('mousemove', onMove)
      map.off('click', onClick)
      map.off('mouseout', onLeave)
      popup.remove()
    }
  }, [map, active])

  return null
}
