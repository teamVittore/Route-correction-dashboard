import type { Map as MLMap, PaddingOptions } from 'maplibre-gl'
import { boundsOf, type LatLon } from '../lib/geo'

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const isMobile = () => typeof window !== 'undefined' && window.innerWidth < 900

/** Keep content clear of the floating panels. */
export function mapPadding(): PaddingOptions {
  if (isMobile()) return { top: 130, bottom: Math.round(window.innerHeight * 0.52) + 30, left: 36, right: 60 }
  return { top: 52 + 50, bottom: 34 + 50, left: 400 + 60, right: 80 }
}

export function fitPoints(map: MLMap, points: LatLon[], opts: { maxZoom?: number; duration?: number } = {}) {
  const b = boundsOf(points)
  if (!b) return
  const reduce = prefersReducedMotion()
  map.fitBounds(b, {
    padding: mapPadding(),
    maxZoom: opts.maxZoom ?? 14.5,
    duration: reduce ? 0 : opts.duration ?? 1400,
    pitch: 0,
    bearing: 0,
    essential: true,
  })
}

export function flyToPoint(map: MLMap, p: LatLon, zoom = 14.2) {
  const pad = mapPadding()
  map.flyTo({
    center: [p.lon, p.lat],
    zoom,
    padding: pad,
    pitch: 0,
    duration: prefersReducedMotion() ? 0 : 1600,
    curve: 1.5,
    essential: true,
  })
}
