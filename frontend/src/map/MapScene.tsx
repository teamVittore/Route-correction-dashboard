import { useEffect, useMemo, useRef } from 'react'
import { Popup, type MapMouseEvent } from 'maplibre-gl'
import { useMap } from './MapProvider'
import { animateActiveDash, setSource } from './layers'
import { fitPoints, prefersReducedMotion } from './camera'
import { useData } from '../store/data'
import { useFix } from '../store/fix'
import { useOrder } from '../store/order'
import { useUi } from '../store/ui'
import { diffDatasets, type Correction, type Dataset } from '../lib/csv'
import { bearing, farOutliers, type LatLon } from '../lib/geo'

type FC = GeoJSON.FeatureCollection
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features })
const pt = (p: LatLon, props: Record<string, unknown>): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })
const line = (ps: LatLon[], props: Record<string, unknown>): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: ps.map((p) => [p.lon, p.lat]) } })

/** Validates suggested_order as a permutation of the route's stop indices. */
export function validPermutation(order: unknown, n: number): order is number[] {
  if (!Array.isArray(order) || order.length !== n) return false
  const seen = new Set<number>()
  for (const v of order) {
    if (!Number.isInteger(v) || v < 0 || v >= n || seen.has(v)) return false
    seen.add(v)
  }
  return true
}

export function useLiveCorrections(): Correction[] {
  const original = useData((s) => s.original)
  const corrected = useData((s) => s.corrected)
  const phase = useFix((s) => s.phase)
  const reviewed = useFix((s) => s.corrections)
  return useMemo(() => {
    if (phase === 'review') return reviewed
    if (!original || !corrected) return []
    return diffDatasets(original, corrected)
  }, [phase, reviewed, original, corrected])
}

export function MapScene() {
  const { map, styleVersion } = useMap()
  const mode = useUi((s) => s.mode)
  const inWorkspace = useUi((s) => s.screen === 'workspace')
  const fitNonce = useUi((s) => s.fitNonce)
  const original = useData((s) => s.original)
  const corrected = useData((s) => s.corrected)
  const selectedRouteId = useData((s) => s.selectedRouteId)
  const phase = useFix((s) => s.phase)
  const routesDone = useFix((s) => s.routesDone)
  const cursor = useFix((s) => s.cursor)
  const decisions = useFix((s) => s.decisions)
  const compare = useFix((s) => s.compare)
  const batchSize = useFix((s) => s.batchSize)
  const selectedId = useFix((s) => s.selectedId)
  const results = useOrder((s) => s.results)
  const view = useOrder((s) => s.view)
  const corrections = useLiveCorrections()

  // Stop order uses the recalibrated copy when there is one.
  const orderDs: Dataset | null = corrected ?? original
  const selectedRoute = useMemo(() => orderDs?.routes.find((r) => r.id === selectedRouteId) ?? null, [orderDs, selectedRouteId])

  // ---- GeoJSON for every overlay source ----
  const data = useMemo(() => {
    const empty = fc([])
    // New stops draws its own layers (StopsScene), not the loaded network.
    if (!original || !inWorkspace || mode === 'stops') return { routes: empty, before: empty, stops: empty, links: empty, from: empty, to: empty, official: empty, suggested: empty }

    const corrById = new Map(corrections.map((c) => [c.locationId, c]))
    const fixMode = mode === 'fix'
    const ds = fixMode ? original : orderDs ?? original
    // "After" = every suggestion except the ones you rejected; "before" = the database coordinates.
    const showBefore = fixMode && compare !== 'after'
    const afterView = fixMode && compare !== 'before'
    const pos = (id: string, fallback: LatLon): LatLon => {
      if (!afterView) return fallback
      const c = corrById.get(id)
      return c && decisions[id] !== 'rejected' ? c.to : fallback
    }
    const changed = (stopIds: string[]) => fixMode && stopIds.some((id) => corrById.has(id))
    const sel = fixMode && phase === 'review' ? corrById.get(selectedId ?? '') : undefined

    const routeState = (index: number, id: string, stopIds: string[]): string => {
      if (mode === 'order') return selectedRouteId ? (id === selectedRouteId ? 'selected' : 'dim') : 'idle'
      if (mode === 'jobs') return 'idle'
      const isChanged = changed(stopIds)
      if (phase === 'running') {
        const inBatch = index >= cursor && index < cursor + batchSize
        return inBatch ? 'active' : isChanged ? 'changed' : index < routesDone ? 'done' : 'pending'
      }
      if (phase === 'paused' || phase === 'error') return isChanged ? 'changed' : index < routesDone ? 'done' : 'pending'
      if (phase === 'review' && sel) return stopIds.includes(sel.locationId) ? 'selected' : 'dim'
      if (phase === 'review') return isChanged ? 'changed' : 'idle'
      return 'idle'
    }

    const routes = fc(
      ds.routes.map((r) =>
        line(r.stops.map((s) => pos(s.locationId, s)), {
          routeId: r.id,
          state: routeState(r.index, r.id, r.stops.map((s) => s.locationId)),
        }),
      ),
    )

    const before = fc(
      showBefore
        ? ds.routes
            .filter((r) => changed(r.stops.map((s) => s.locationId)))
            .map((r) => line(r.stops, {
              routeId: r.id,
              selected: !!sel && r.stops.some((s) => s.locationId === sel.locationId),
              dim: !!sel && !r.stops.some((s) => s.locationId === sel.locationId),
            }))
        : [],
    )

    const selStopIds = new Set(selectedRoute?.stops.map((s) => s.locationId) ?? [])
    const stops = fc(
      [...ds.stops.values()]
        .filter((s) => !(fixMode && corrById.has(s.locationId)))
        .map((s) =>
          pt(s, {
            id: s.locationId, name: s.name,
            state: mode === 'order' && selectedRouteId && !selStopIds.has(s.locationId) ? 'dim' : 'idle',
          }),
        ),
    )

    let links = empty, from = empty, to = empty
    if (fixMode) {
      const props = (c: Correction) => ({ id: c.locationId, name: c.name, decision: decisions[c.locationId] ?? 'pending', selected: c.locationId === selectedId })
      links = compare === 'both' ? fc(corrections.map((c) => line([c.from, c.to], props(c)))) : empty
      from = compare !== 'after' ? fc(corrections.map((c) => pt(c.from, { ...props(c), kind: 'from' }))) : empty
      to = compare === 'before' ? empty : fc(corrections.map((c) => pt(c.to, { ...props(c), kind: 'to', bearing: bearing(c.from, c.to) })))
    }

    let official = empty, suggested = empty
    if (mode === 'order' && selectedRoute) {
      official = view !== 'suggested' ? fc([line(selectedRoute.stops, {})]) : empty
      const r = results[selectedRoute.id]
      if (r?.status === 'done' && r.data.route_sequence_error === 'yes' && validPermutation(r.data.suggested_order, selectedRoute.stops.length) && view !== 'official') {
        suggested = fc([line(r.data.suggested_order.map((i) => selectedRoute.stops[i]), {})])
      }
    }
    return { routes, before, stops, links, from, to, official, suggested }
  }, [inWorkspace, original, orderDs, corrections, decisions, compare, batchSize, mode, phase, routesDone, cursor, selectedId, selectedRoute, selectedRouteId, results, view])

  useEffect(() => {
    if (!map || !map.getSource('routes')) return
    setSource(map, 'routes', data.routes)
    setSource(map, 'routes-before', data.before)
    setSource(map, 'stops', data.stops)
    setSource(map, 'corr-links', data.links)
    setSource(map, 'corr-from', data.from)
    setSource(map, 'corr-to', data.to)
    setSource(map, 'order-official', data.official)
    setSource(map, 'order-suggested', data.suggested)
  }, [map, styleVersion, data])

  // ---- Marching ants while processing ----
  useEffect(() => {
    if (!map || phase !== 'running' || mode !== 'fix' || prefersReducedMotion()) return
    return animateActiveDash(map)
  }, [map, phase, mode, styleVersion])

  // ---- Camera ----
  // Frame the main network; a stop typed thousands of km away should not zoom the map out to a continent.
  const allPoints = useMemo(() => (original ? farOutliers([...original.stops.values()]).core : []), [original])
  const lastFitKey = useRef('')

  useEffect(() => {
    // New stops frames its own route (StopsScene).
    if (!map || !inWorkspace || mode === 'stops') return
    let key = ''
    let points: LatLon[] = []
    let maxZoom = 14.5
    const sel = corrections.find((c) => c.locationId === selectedId)
    if (mode === 'fix' && phase === 'running' && original?.routes[cursor]) {
      key = `run:${cursor}`
      points = original.routes[cursor].stops
      maxZoom = 13.2
    } else if (mode === 'fix' && phase === 'review' && sel) {
      key = `corr:${sel.locationId}`
      const neighbours: LatLon[] = []
      for (const r of original?.routes ?? []) {
        const i = r.stops.findIndex((s) => s.locationId === sel.locationId)
        if (i >= 0) { if (r.stops[i - 1]) neighbours.push(r.stops[i - 1]); if (r.stops[i + 1]) neighbours.push(r.stops[i + 1]); break }
      }
      // A stop that moved hundreds of km (e.g. foreign coordinates) is framed at its new spot;
      // the dashed 'before' path still points back to where it was.
      points = sel.distance > 100_000 ? [sel.to, ...neighbours] : [sel.from, sel.to, ...neighbours]
      maxZoom = 15
    } else if (mode === 'order' && selectedRoute) {
      key = `route:${selectedRoute.id}`
      points = selectedRoute.stops
      maxZoom = 14
    } else if (original) {
      key = `all:${original.fileName}:${original.rows.length}`
      points = allPoints
      maxZoom = 12.8
    }
    key += `:${mode}:${fitNonce}`
    if (!points.length || key === lastFitKey.current) return
    lastFitKey.current = key
    fitPoints(map, points, { maxZoom })
  }, [map, inWorkspace, mode, phase, cursor, selectedId, corrections, selectedRoute, original, allPoints, fitNonce])

  // ---- Interaction: hover tooltip + click to select ----
  useEffect(() => {
    if (!map) return
    const popup = new Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'map-tip' })
    const layers = ['corr-to', 'corr-from', 'stops-circle', 'routes-line', 'routes-before']
    const onMove = (e: MapMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas()) { popup.remove(); return }
      const present = layers.filter((l) => map.getLayer(l))
      const f = map.queryRenderedFeatures(e.point, { layers: present })[0]
      if (!f) { map.getCanvas().style.cursor = ''; popup.remove(); return }
      const p = f.properties as Record<string, string>
      const routeMode = useUi.getState().mode === 'order' || useUi.getState().mode === 'stops'
      const clickable = f.layer.id.startsWith('corr') || (f.layer.id === 'routes-line' && routeMode)
      map.getCanvas().style.cursor = clickable ? 'pointer' : ''
      const label =
        f.layer.id === 'routes-line' ? `Route ${p.routeId}` :
        f.layer.id === 'routes-before' ? `Route ${p.routeId} · before correction` :
        f.layer.id === 'corr-from' ? `${p.name} · original position` :
        f.layer.id === 'corr-to' ? `${p.name} · suggested position` : p.name
      const el = document.createElement('span')
      el.textContent = label
      popup.setLngLat(e.lngLat).setDOMContent(el).addTo(map)
    }
    const onLeave = () => { map.getCanvas().style.cursor = ''; popup.remove() }
    const onClick = (e: MapMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas()) return
      const present = layers.filter((l) => map.getLayer(l))
      const f = map.queryRenderedFeatures(e.point, { layers: present })[0]
      if (!f) return
      const p = f.properties as Record<string, string>
      if (f.layer.id.startsWith('corr') && useFix.getState().phase === 'review') useFix.getState().select(p.id)
      else if (f.layer.id === 'routes-line' && (useUi.getState().mode === 'order' || useUi.getState().mode === 'stops')) useData.getState().selectRoute(p.routeId)
    }
    map.on('mousemove', onMove)
    map.on('mouseout', onLeave)
    map.on('click', onClick)
    return () => {
      map.off('mousemove', onMove)
      map.off('mouseout', onLeave)
      map.off('click', onClick)
      popup.remove()
    }
  }, [map])

  return null
}
