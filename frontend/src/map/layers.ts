import type { Map as MLMap, GeoJSONSource } from 'maplibre-gl'
import { useSession } from '../store/session'

/** Ink colours per theme; match the CSS variables in index.css. */
export function inks(theme: 'light' | 'dark') {
  return theme === 'dark'
    ? { ink: '#efe6ee', paper: '#1b1720', mark: '#b893ff', ok: '#6cc391', bad: '#ee7d66', warn: '#e0a84a', fire: '#ff9100', faint: '#8a8094', grid: 'rgba(239,230,238,0.10)' }
    : { ink: '#221a2e', paper: '#f8f1f3', mark: '#5524b3', ok: '#2c7349', bad: '#ad3b25', warn: '#a86a12', fire: '#f57c00', faint: '#8d8398', grid: 'rgba(34,26,46,0.10)' }
}

export const SOURCES = ['graticule', 'routes-before', 'routes', 'stops', 'corr-links', 'corr-from', 'corr-to', 'order-official', 'order-suggested', 'ledger-before', 'ledger-after', 'ledger-moves', 'ledger-stops', 'ns-route', 'ns-trails', 'ns-pings'] as const
export type SourceId = (typeof SOURCES)[number]

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

export function setSource(map: MLMap, id: SourceId, data: GeoJSON.FeatureCollection) {
  const src = map.getSource(id) as GeoJSONSource | undefined
  src?.setData(data)
}

/** Arrowhead icon (points north; rotated per feature) drawn on a canvas so it works without sprites. */
function arrowImage(color: string) {
  const s = 32
  const c = document.createElement('canvas')
  c.width = c.height = s
  const g = c.getContext('2d')!
  g.fillStyle = color
  g.beginPath()
  g.moveTo(s / 2, 4)
  g.lineTo(s / 2 + 9, s - 6)
  g.lineTo(s / 2, s - 11)
  g.lineTo(s / 2 - 9, s - 6)
  g.closePath()
  g.fill()
  return g.getImageData(0, 0, s, s)
}

/** Adds all overlay sources and layers. Called again after every style change. */
export function installOverlay(map: MLMap) {
  const k = inks(useSession.getState().theme)
  for (const id of SOURCES) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY })
  }
  for (const [name, color] of [['arrow-mark', k.mark], ['arrow-ok', k.ok], ['arrow-bad', k.faint]] as const) {
    if (!map.hasImage(name)) map.addImage(name, arrowImage(color), { pixelRatio: 2 })
  }
  const state = <T,>(values: Record<string, T>, fallback: T) =>
    ['match', ['get', 'state'], ...Object.entries(values).flat(), fallback] as unknown as never
  const decision = <T,>(accepted: T, rejected: T, pending: T) =>
    ['match', ['get', 'decision'], 'accepted', accepted, 'rejected', rejected, pending] as unknown as never

  map.addLayer({ id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': k.grid, 'line-width': 1 } })

  // Before: the old path of every changed route, dashed in red ink
  map.addLayer({
    id: 'routes-before', type: 'line', source: 'routes-before',
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: {
      'line-color': k.bad,
      'line-width': ['case', ['get', 'selected'], 2.4, 1.8],
      'line-opacity': ['case', ['get', 'dim'], 0.25, 0.85],
      'line-dasharray': [2, 1.6],
    },
  })

  // Routes: ink lines ("after" for changed routes)
  map.addLayer({
    id: 'routes-line', type: 'line', source: 'routes',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': state({ active: k.mark, selected: k.mark, changed: k.mark, scan: k.warn }, k.ink),
      'line-width': state({ active: 3, selected: 3.2, scan: 3.4, changed: 2.6, done: 1.8 }, 1.5),
      'line-opacity': state({ active: 1, selected: 1, scan: 1, changed: 1, done: 0.85, pending: 0.22, dim: 0.16 }, 0.6),
    },
  })
  map.addLayer({
    id: 'routes-active-dash', type: 'line', source: 'routes',
    filter: ['==', ['get', 'state'], 'active'],
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': k.paper, 'line-width': 1.4, 'line-dasharray': [0, 4, 3] },
  })

  // Stops: small open circles
  map.addLayer({
    id: 'stops-circle', type: 'circle', source: 'stops',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.8, 13, 3.5, 16, 5.5],
      'circle-color': k.paper,
      'circle-stroke-color': k.ink,
      'circle-stroke-width': 1.2,
      'circle-opacity': state({ dim: 0.3 }, 1),
      'circle-stroke-opacity': state({ dim: 0.3 }, 1),
    },
  })

  // New stops: the route's plotted line (amber), Firebase GPS trails (orange, one shade per day) and,
  // for a highlighted trail, its individual pings. Drawn under the stop markers (DOM markers).
  map.addLayer({
    id: 'ns-route-casing', type: 'line', source: 'ns-route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': k.paper, 'line-width': 7, 'line-opacity': 0.85 },
  })
  map.addLayer({
    id: 'ns-route', type: 'line', source: 'ns-route',
    filter: ['!', ['get', 'straight']],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': k.warn, 'line-width': 3.4, 'line-opacity': ['case', ['get', 'muted'], 0.45, 1] },
  })
  // No plotted polyline: straight lines between stops, dashed so they do not pass for the road.
  map.addLayer({
    id: 'ns-route-straight', type: 'line', source: 'ns-route',
    filter: ['get', 'straight'],
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': k.warn, 'line-width': 2.4, 'line-opacity': ['case', ['get', 'muted'], 0.45, 0.9], 'line-dasharray': [2, 1.5] },
  })
  map.addLayer({
    id: 'ns-trails', type: 'line', source: 'ns-trails',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['case', ['get', 'focus'], 4, 2.4],
      'line-opacity': ['case', ['get', 'dim'], 0.18, ['get', 'focus'], 1, 0.82],
    },
  })
  map.addLayer({
    id: 'ns-pings', type: 'circle', source: 'ns-pings',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 1.6, 15, 3.2, 18, 4.5],
      'circle-color': k.paper,
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': 1.4,
    },
  })

  // Corrections: ring at the original, dashed leader, arrowhead, dot at the suggested position
  map.addLayer({
    id: 'corr-links', type: 'line', source: 'corr-links',
    paint: {
      'line-color': decision(k.ok, k.faint, k.mark),
      'line-width': ['case', ['get', 'selected'], 1.8, 1.3],
      'line-dasharray': [3, 2],
    },
  })
  map.addLayer({
    id: 'corr-from', type: 'circle', source: 'corr-from',
    paint: {
      'circle-radius': 9,
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': decision(k.faint, k.bad, k.mark),
      'circle-stroke-width': 1.5,
      'circle-stroke-opacity': ['case', ['get', 'selected'], 0, 1],
    },
  })
  map.addLayer({
    id: 'corr-arrow', type: 'symbol', source: 'corr-to',
    layout: {
      'icon-image': decision('arrow-ok', 'arrow-bad', 'arrow-mark'),
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-offset': [0, 18],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  })
  map.addLayer({
    id: 'corr-to', type: 'circle', source: 'corr-to',
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 6, 4.5],
      'circle-color': decision(k.ok, k.faint, k.mark),
      'circle-stroke-color': k.paper,
      'circle-stroke-width': 1.5,
    },
  })

  // Stop order
  map.addLayer({
    id: 'order-official', type: 'line', source: 'order-official',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': k.ink, 'line-width': 2.6 },
  })
  map.addLayer({
    id: 'order-suggested', type: 'line', source: 'order-suggested',
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': k.warn, 'line-width': 2.6, 'line-dasharray': [2, 1.5] },
  })

  // Ledger: a saved correction, plotted before (dashed red) vs after (purple)
  map.addLayer({
    id: 'ledger-before', type: 'line', source: 'ledger-before',
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': k.bad, 'line-width': 2, 'line-opacity': 0.8, 'line-dasharray': [2, 1.6] },
  })
  map.addLayer({
    id: 'ledger-after', type: 'line', source: 'ledger-after',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': k.mark, 'line-width': 3.2 },
  })
  map.addLayer({
    id: 'ledger-moves', type: 'line', source: 'ledger-moves',
    paint: { 'line-color': k.mark, 'line-width': ['case', ['get', 'focus'], 2, 1.3], 'line-dasharray': [3, 2] },
  })
  map.addLayer({
    id: 'ledger-from', type: 'circle', source: 'ledger-stops',
    filter: ['==', ['get', 'kind'], 'from'],
    paint: { 'circle-radius': ['case', ['get', 'focus'], 11, 8], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': k.bad, 'circle-stroke-width': 1.5 },
  })
  map.addLayer({
    id: 'ledger-stop', type: 'circle', source: 'ledger-stops',
    filter: ['==', ['get', 'kind'], 'stop'],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 13, 3.8, 16, 5.5],
      'circle-color': k.paper,
      'circle-stroke-color': k.mark,
      'circle-stroke-width': 1.5,
    },
  })
  map.addLayer({
    id: 'ledger-to', type: 'circle', source: 'ledger-stops',
    filter: ['==', ['get', 'kind'], 'to'],
    paint: {
      'circle-radius': ['case', ['get', 'focus'], 7, 5],
      'circle-color': k.mark,
      'circle-stroke-color': k.paper,
      'circle-stroke-width': 1.5,
    },
  })
}

/** Marching dashes on the route being processed. Returns a stop function. */
export function animateActiveDash(map: MLMap): () => void {
  const seq = [
    [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
    [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5],
  ]
  let step = 0
  let raf = 0
  let last = 0
  const tick = (t: number) => {
    if (t - last > 60) {
      last = t
      step = (step + 1) % seq.length
      if (map.getLayer('routes-active-dash')) map.setPaintProperty('routes-active-dash', 'line-dasharray', seq[step])
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(raf)
}
