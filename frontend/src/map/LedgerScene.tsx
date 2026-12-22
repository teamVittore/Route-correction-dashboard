import { useEffect, useMemo, useRef, useState } from 'react'
import { useMap } from './MapProvider'
import { setSource } from './layers'
import { isMobile, prefersReducedMotion } from './camera'
import { boundsOf } from '../lib/geo'
import { useLedger } from '../store/ledger'
import { useBeforeAfter } from '../store/beforeAfter'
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

/** Screens that plot routes before and after with these layers. */
const PLOT_SCREENS = new Set(['ledger', 'beforeAfter'])

/**
 * Draws the plotted routes before and after (one route or several) and frames them beside the
 * docked window: the ledger's, or a corrected file's on the Before and after screen.
 */
export function LedgerScene() {
  const { map, styleVersion } = useMap()
  const screen = useUi((s) => s.screen)
  const file = screen === 'beforeAfter'
  const ledgerPlot = useLedger((s) => s.plotted)
  const ledgerFocus = useLedger((s) => s.focusStop)
  const ledgerCompare = useLedger((s) => s.compare)
  const filePlot = useBeforeAfter((s) => s.plotted)
  const fileFocus = useBeforeAfter((s) => s.focusStop)
  const fileCompare = useBeforeAfter((s) => s.compare)
  const plotted = file ? filePlot : ledgerPlot
  const focusStop = file ? fileFocus : ledgerFocus
  const compare = file ? fileCompare : ledgerCompare
  const shown: LedgerRoute[] | null = PLOT_SCREENS.has(screen) && plotted?.status === 'ready' && plotted.routes.length ? plotted.routes : null

  const data = useMemo(() => {
    if (!shown) return { before: fc([]), after: fc([]), moves: fc([]), stops: fc([]) }
    const ll = (p: { lat: number; lon: number }) => [p.lon, p.lat]
    const line = (coords: number[][], props = {}): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } })
    const point = (c: number[], props: Record<string, unknown>): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c } })
    const stops = shown.flatMap((r) => r.stops)
    const moved = shown.flatMap((r) => r.moved)
    const isFocus = (s: Parameters<typeof stopKey>[0]) => stopKey(s) === focusStop
    const changed = shown.filter((r) => r.moved.length)
    const unchanged = shown.filter((r) => !r.moved.length)
    const plain = stops.filter((s) => !s.to).map((s) => point(ll(s.from), { kind: 'stop', name: s.name }))
    const fromPts = moved.map((s) => point(ll(s.from), { kind: 'from', name: s.name, focus: isFocus(s) }))
    const toPts = moved.map((s) => point(ll(s.to!), { kind: 'to', name: s.name, focus: isFocus(s) }))
    const original = changed.map((r) => line(r.stops.map((s) => ll(s.from))))
    if (compare === 'before') {
      // Only the original positions; routes that never changed keep their usual line.
      return { before: fc(original), after: fc(unchanged.map((r) => line(r.stops.map((s) => ll(s.from))))), moves: fc([]), stops: fc([...plain, ...fromPts]) }
    }
    const after = fc(shown.map((r) => line(r.stops.map((s) => ll(s.to ?? s.from)))))
    if (compare === 'after') return { before: fc([]), after, moves: fc([]), stops: fc([...plain, ...toPts]) }
    return {
      // Before is drawn only for routes that changed; unchanged routes are just the "after" line.
      before: fc(original),
      after,
      moves: fc(moved.map((s) => line([ll(s.from), ll(s.to!)], { focus: isFocus(s) }))),
      stops: fc([...plain, ...fromPts, ...toPts]),
    }
  }, [shown, focusStop, compare])

  useEffect(() => {
    if (!map || !map.getSource('ledger-before')) return
    setSource(map, 'ledger-before', data.before)
    setSource(map, 'ledger-after', data.after)
    setSource(map, 'ledger-moves', data.moves)
    setSource(map, 'ledger-stops', data.stops)
  }, [map, styleVersion, data])

  // Shown on its own, the original line is drawn as boldly as the corrected one.
  useEffect(() => {
    if (!map || !map.getLayer('ledger-before')) return
    const solo = compare === 'before'
    map.setPaintProperty('ledger-before', 'line-width', solo ? 3.2 : 2)
    map.setPaintProperty('ledger-before', 'line-opacity', solo ? 1 : 0.8)
  }, [map, styleVersion, compare])

  // Shader warm-up. The first time the ledger layers draw, WebGL compiles their programs (~250 ms
  // in one frame), which used to land on the first "Plot" click. Instead, draw a short sample of
  // every ledger layer under the list window when the ledger opens, then clear it after two frames.
  const latest = useRef(data)
  latest.current = data
  const warmed = useRef(-1)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!map || !PLOT_SCREENS.has(screen) || shown || warmed.current === styleVersion || !map.getSource('ledger-before')) return
    // Wait for the fly-in from the globe to land: the sample must be drawn at a working zoom.
    if (map.isMoving() || map.getZoom() < 8) {
      const retry = () => setRetry((n) => n + 1)
      map.once('moveend', retry)
      return () => { map.off('moveend', retry) }
    }
    warmed.current = styleVersion
    const c = map.getCenter()
    // A few pixels long at the drift zoom: shorter segments are dropped and the dashed-line programs would not compile.
    const a = [c.lng, c.lat], b = [c.lng + 0.003, c.lat + 0.001]
    const seg = fc([{ type: 'Feature', properties: { focus: false }, geometry: { type: 'LineString', coordinates: [a, b] } }])
    const pt = (kind: string): GeoJSON.Feature => ({ type: 'Feature', properties: { kind, focus: false, name: '' }, geometry: { type: 'Point', coordinates: a } })
    const ids = ['ledger-before', 'ledger-after', 'ledger-moves', 'ledger-stops'] as const
    setSource(map, 'ledger-before', seg)
    setSource(map, 'ledger-after', seg)
    setSource(map, 'ledger-moves', seg)
    setSource(map, 'ledger-stops', fc([pt('stop'), pt('from'), pt('to')]))
    // setData is processed in a worker: wait until each source reports its new data, then let
    // two frames draw it (that is when the programs compile) before clearing.
    const ready = new Set<string>()
    let frames = 0
    let done = false
    const finish = () => {
      if (done) return
      done = true
      map.off('render', onRender)
      map.off('sourcedata', onData)
      clearTimeout(timer)
      for (const id of ids) setSource(map, id, latest.current[id.slice(7) as 'before' | 'after' | 'moves' | 'stops'])
    }
    const onData = (e: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (e.sourceId && e.isSourceLoaded && (ids as readonly string[]).includes(e.sourceId)) ready.add(e.sourceId)
    }
    const onRender = () => {
      if (ready.size < ids.length) return
      if (++frames >= 3) finish()
    }
    map.on('sourcedata', onData)
    map.on('render', onRender)
    map.triggerRepaint()
    const timer = setTimeout(finish, 3000)
    return finish
  }, [map, styleVersion, screen, shown, retry])

  // Leaving a plot: pull back out so the drift resumes over the wider network.
  const wasShown = useRef(false)
  useEffect(() => {
    if (!map) return
    if (shown) { wasShown.current = true; return }
    if (!wasShown.current) return
    wasShown.current = false
    if (!PLOT_SCREENS.has(useUi.getState().screen)) return
    map.easeTo({ zoom: Math.max(10.6, map.getZoom() - 1.6), bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: prefersReducedMotion() ? 0 : 1600, essential: true })
  }, [map, shown])

  // Frame the whole route when it is plotted, or a single correction when a stop is focused: the
  // original position in Before, the corrected one in After, both in Compare.
  const framed = useRef<{ routes: LedgerRoute[] | null; key: string }>({ routes: null, key: '' })
  useEffect(() => {
    if (!map || !shown) { framed.current = { routes: null, key: '' }; return }
    const stop = focusStop ? shown.flatMap((r) => r.moved).find((s) => stopKey(s) === focusStop) : undefined
    // Switching Before / After only moves the camera while a stop is focused.
    const key = stop ? `${focusStop}|${compare}` : 'route'
    const freshPlot = framed.current.routes !== shown
    if (!freshPlot && framed.current.key === key) return
    framed.current = { routes: shown, key }

    const pts = stop
      ? compare === 'before' ? [stop.from] : compare === 'after' ? [stop.to!] : [stop.from, stop.to!]
      : shown.flatMap((r) => r.stops).flatMap((s) => (s.to ? [s.from, s.to] : [s.from]))
    const b = boundsOf(pts)
    if (!b) return
    map.fitBounds(b, {
      padding: ledgerPadding(),
      maxZoom: stop ? 15.5 : 14,
      bearing: 0,
      // A new plot flies in on an arc. Moving to or from a stop glides straight there: the default
      // arc zooms out and back in, which looked like a loop and loaded tiles at every zoom on the way.
      linear: !freshPlot,
      duration: prefersReducedMotion() ? 0 : freshPlot ? 1800 : 900,
      essential: true,
    })
  }, [map, shown, focusStop, compare])

  return null
}
