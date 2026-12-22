import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AttributionControl, Map as MLMap, setWorkerUrl, type StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useSession } from '../store/session'
import { installOverlay } from './layers'
import { worldView } from './camera'
import { useUi } from '../store/ui'

// MapLibre v6 finds its worker relative to its own module, which Vite's pre-bundling moves.
setWorkerUrl(workerUrl)

const STYLE_URL = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
} as const

const TINT = {
  // land / ocean: the zoomed-out globe, coloured so it stands off the page; they fade to the
  // working background / water by zoom 6.
  dark: { background: '#17131c', water: '#221c2c', glow: '#7a4ae0', space: '#120f17', land: '#4a3d5b', ocean: '#2b2044' },
  light: { background: '#f2eaed', water: '#ddd4e2', glow: '#b9a2e6', space: '#f8f1f3', land: '#e6d9e3', ocean: '#c9b8dc' },
} as const

/**
 * A globe when zoomed out (the landing screen shows the whole world), flat mercator from zoom 6,
 * so the working views (zoom 10+) are exactly as before.
 */
function globeStyle(style: StyleSpecification, theme: 'dark' | 'light', offline = false): StyleSpecification {
  const t = TINT[theme]
  const byZoom = (far: string, near: string) => ['interpolate', ['linear'], ['zoom'], 4, far, 6, near]
  const layers = style.layers.map((layer) => {
    if (layer.type === 'background') {
      // Offline there is no water layer: the bare globe is drawn in the ocean colour.
      return { ...layer, paint: { ...layer.paint, 'background-color': byZoom(offline ? t.ocean : t.land, t.background) } }
    }
    if (layer.type === 'fill' && /water|ocean|sea/i.test(layer.id)) {
      return { ...layer, paint: { ...layer.paint, 'fill-color': byZoom(t.ocean, t.water) } }
    }
    // No place names on the zoomed-out globe; they only matter at working zooms.
    if (layer.type === 'symbol') return { ...layer, minzoom: Math.max(layer.minzoom ?? 0, 5) }
    return layer
  }) as StyleSpecification['layers']
  return { ...style, layers } as StyleSpecification
}

/**
 * The globe (and its atmosphere) is switched on only for the landing screen and its flights:
 * globe rendering costs more per frame, so the working views use plain mercator.
 */
export function setGlobe(map: MLMap, on: boolean) {
  // Mid style swap (first load, theme change) there is nothing to set yet; the caller runs
  // again on 'style.load' (styleVersion), so skipping here is safe.
  if (!(map as unknown as { style?: { _loaded?: boolean } }).style?._loaded) return
  const theme = useSession.getState().theme
  const t = TINT[theme]
  if (on) {
    map.setProjection({ type: ['interpolate', ['linear'], ['zoom'], 4, 'vertical-perspective', 6, 'mercator'] } as never)
    map.setSky({
      'sky-color': t.space,
      'horizon-color': t.glow,
      'fog-color': t.space,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.85, 4, 0.6, 6, 0],
    } as never)
  } else {
    map.setProjection({ type: 'mercator' })
    map.setSky(undefined as never)
  }
}

type Ctx = { map: MLMap | null; styleVersion: number; offline: boolean }
const MapCtx = createContext<Ctx>({ map: null, styleVersion: 0, offline: false })
export const useMap = () => useContext(MapCtx)

export const KOLLAM: [number, number] = [76.6141, 8.8932]

async function loadStyle(theme: 'dark' | 'light'): Promise<{ style: StyleSpecification; offline: boolean }> {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 6000)
    const res = await fetch(STYLE_URL[theme], { signal: ctrl.signal })
    clearTimeout(t)
    if (!res.ok) throw new Error(String(res.status))
    const style = (await res.json()) as StyleSpecification
    const tint = TINT[theme]
    for (const layer of style.layers) {
      if (layer.type === 'background') layer.paint = { ...layer.paint, 'background-color': tint.background }
      else if (layer.type === 'fill' && /water|ocean|sea/i.test(layer.id)) layer.paint = { ...layer.paint, 'fill-color': tint.water }
    }
    return { style: globeStyle(style, theme), offline: false }
  } catch {
    // Offline or blocked tiles: the overlays still render on a plain background.
    return {
      offline: true,
      style: globeStyle({
        version: 8,
        sources: {},
        layers: [{ id: 'background', type: 'background', paint: { 'background-color': TINT[theme].background } }],
      }, theme, true),
    }
  }
}

export function MapProvider({ children }: { children: ReactNode }) {
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MLMap | null>(null)
  const [styleVersion, setStyleVersion] = useState(0)
  const [offline, setOffline] = useState(false)
  /** Why the map cannot draw (no WebGL2, or the browser dropped the graphics context), or null. */
  const [glProblem, setGlProblem] = useState<'unavailable' | 'lost' | null>(null)
  const theme = useSession((s) => s.theme)

  useEffect(() => {
    if (!container.current) return
    let m: MLMap
    try {
      m = new MLMap({
        container: container.current,
        style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': TINT[useSession.getState().theme].background } }] },
        // On the landing screen the globe starts a little further out and settles in; opened
        // straight on a working page (refresh, a link), start over Kollam instead of flying down.
        ...(useUi.getState().screen === 'landing'
          ? { center: worldView().center, zoom: worldView().zoom - 0.6 }
          : { center: KOLLAM, zoom: useUi.getState().screen === 'workspace' ? 11.2 : 10.8 }),
        pitch: 0,
        bearing: 0,
        attributionControl: false,
        // A survey sheet is flat and north-up.
        maxPitch: 0,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      })
    } catch (e) {
      // No WebGL2 (often switched off by the browser after a graphics crash): keep the app usable
      // without the map instead of letting the error blank the whole page.
      console.error(e)
      setGlProblem('unavailable')
      return
    }
    m.on('webglcontextlost', () => setGlProblem('lost'))
    m.on('webglcontextrestored', () => setGlProblem(null))
    m.touchZoomRotate.disableRotation()
    m.addControl(new AttributionControl({ compact: true, customAttribution: 'Map data © OpenStreetMap contributors · OpenFreeMap' }), 'bottom-right')
    // The basemap references a few sprite images it doesn't ship; register blanks to keep the console clean.
    m.on('styleimagemissing', (e) => {
      if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) })
    })
    m.on('style.load', () => {
      installOverlay(m)
      setStyleVersion((v) => v + 1)
    })
    // Start with the attribution collapsed to its (i) button so it doesn't run under the legend.
    m.once('load', () => m.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'))
    setMap(m)
    ;(window as unknown as { __map?: MLMap }).__map = m
    return () => {
      m.remove()
      setMap(null)
    }
  }, [])

  useEffect(() => {
    if (!map) return
    let cancelled = false
    loadStyle(theme).then(({ style, offline }) => {
      if (cancelled) return
      setOffline(offline)
      map.setStyle(style, { diff: false })
    })
    return () => { cancelled = true }
  }, [map, theme])

  return (
    <MapCtx.Provider value={{ map, styleVersion, offline }}>
      {/* MapLibre's CSS makes its container position:relative, so the fixed sizing lives on a wrapper. */}
      <div className="fixed inset-0" role="region" aria-label="Route map">
        <div ref={container} className="h-full w-full" data-testid="map" />
      </div>
      {children}
      {glProblem && <MapUnavailable problem={glProblem} />}
    </MapCtx.Provider>
  )
}

/** Shown over the app when the map cannot draw; everything else keeps working. */
function MapUnavailable({ problem }: { problem: 'unavailable' | 'lost' }) {
  return (
    <div role="alert" className="fixed left-1/2 top-4 z-[90] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 rounded-[4px] border border-bad/60 bg-paper px-5 py-4 shadow-lg" data-testid="map-unavailable">
      <p className="cond text-[16px] font-semibold text-ink">{problem === 'lost' ? 'The map stopped drawing' : 'The map cannot be shown in this browser'}</p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">
        {problem === 'lost'
          ? 'The browser reset its graphics (WebGL). Reload the page to bring the map back.'
          : 'WebGL2 is turned off. Browsers do this after the graphics driver crashes a few times. Close every window of the browser and open it again; if that does not help, turn on hardware acceleration in the browser settings. The rest of the dashboard still works.'}
      </p>
      <button className="mt-3 text-[13px] font-medium text-ink underline underline-offset-2" onClick={() => window.location.reload()}>Reload the page</button>
    </div>
  )
}
