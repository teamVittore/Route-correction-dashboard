import { useEffect, useMemo, useRef } from 'react'
import { useMap } from './MapProvider'
import { setSource } from './layers'
import { isMobile, prefersReducedMotion } from './camera'
import { boundsOf } from '../lib/geo'
import { useLedger } from '../store/ledger'
import { stopKey, type LedgerRoute } from '../lib/api/corrections'
import { useUi } from '../store/ui'

type FC = GeoJSON.FeatureCollection
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features })

/** Width of the docked ledger window, shared with the window itself. */
export const LEDGER_DOCK = 420

export function ledgerPadding() {
  if (isMobile()) return { top: 60, bottom: Math.round(window.innerHeight * 0.5) + 30, left: 40, right: 40 }
  return { top: 70, bottom: 70, left: 80, right: LEDGER_DOCK + 24 + 60 }
}

/** Draws the plotted ledger routes (one route or a whole district) and frames them beside the docked window. */
export function LedgerScene() {
  const { map, styleVersion } = useMap()
  const screen = useUi((s) => s.screen)
  const plotted = useLedger((s) => s.plotted)
  const focusStop = useLedger((s) => s.focusStop)
  const shown: LedgerRoute[] | null = screen === 'ledger' && plotted?.status === 'ready' && plotted.routes.length ? plotted.routes : null

  const data = useMemo(() => {
    if (!shown) return { before: fc([]), after: fc([]), moves: fc([]), stops: fc([]) }
    const ll = (p: { lat: number; lon: number }) => [p.lon, p.lat]
    const line = (coords: number[][], props = {}): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } })
    const point = (c: number[], props: Record<string, unknown>): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c } })
    const stops = shown.flatMap((r) => r.stops)
    const moved = shown.flatMap((r) => r.moved)
    const isFocus = (s: Parameters<typeof stopKey>[0]) => stopKey(s) === focusStop
    return {
      // Before is drawn only for routes that changed; unchanged routes are just the "after" line.
      before: fc(shown.filter((r) => r.moved.length).map((r) => line(r.stops.map((s) => ll(s.from))))),
      after: fc(shown.map((r) => line(r.stops.map((s) => ll(s.to ?? s.from))))),
      moves: fc(moved.map((s) => line([ll(s.from), ll(s.to!)], { focus: isFocus(s) }))),
      stops: fc([
        ...stops.filter((s) => !s.to).map((s) => point(ll(s.from), { kind: 'stop', name: s.name })),
        ...moved.map((s) => point(ll(s.from), { kind: 'from', name: s.name, focus: isFocus(s) })),
        ...moved.map((s) => point(ll(s.to!), { kind: 'to', name: s.name, focus: isFocus(s) })),
      ]),
    }
  }, [shown, focusStop])

  useEffect(() => {
    if (!map || !map.getSource('ledger-before')) return
    setSource(map, 'ledger-before', data.before)
    setSource(map, 'ledger-after', data.after)
    setSource(map, 'ledger-moves', data.moves)
    setSource(map, 'ledger-stops', data.stops)
  }, [map, styleVersion, data])

  // Leaving a plot: pull back out so the drift resumes over the wider network.
  const wasShown = useRef(false)
  useEffect(() => {
    if (!map) return
    if (shown) { wasShown.current = true; return }
    if (!wasShown.current) return
    wasShown.current = false
    if (useUi.getState().screen !== 'ledger') return
    map.easeTo({ zoom: Math.max(10.6, map.getZoom() - 1.6), bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: prefersReducedMotion() ? 0 : 1600, essential: true })
  }, [map, shown])

  // Frame the whole route when it is plotted, or a single correction when a stop is focused.
  useEffect(() => {
    if (!map || !shown) return
    const stop = shown.flatMap((r) => r.moved).find((s) => stopKey(s) === focusStop)
    const pts = stop ? [stop.from, stop.to!] : shown.flatMap((r) => r.stops).flatMap((s) => (s.to ? [s.from, s.to] : [s.from]))
    const b = boundsOf(pts)
    if (!b) return
    map.fitBounds(b, {
      padding: ledgerPadding(),
      maxZoom: stop ? 15.5 : 14,
      bearing: 0,
      duration: prefersReducedMotion() ? 0 : stop ? 1100 : 1800,
      essential: true,
    })
  }, [map, shown, focusStop])

  return null
}
