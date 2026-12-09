import type { Map as MLMap, PaddingOptions } from 'maplibre-gl'
import { boundsOf, type LatLon } from '../lib/geo'

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

let softGl: boolean | null = null
/**
 * True when WebGL runs in software (no usable GPU: SwiftShader, llvmpipe, ...). The landing globe
 * then stays still and the glass skips its blur, since every frame is rendered on the CPU.
 */
export function isSoftwareGl(): boolean {
  if (softGl !== null) return softGl
  softGl = false
  try {
    const gl = document.createElement('canvas').getContext('webgl')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    const renderer = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    softGl = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch { /* keep false */ }
  if (softGl) document.documentElement.classList.add('soft-gl')
  return softGl
}

export const isMobile = () => typeof window !== 'undefined' && window.innerWidth < 900

/** Landing view: the whole globe, centred a little north of Kerala, sized to the viewport. */
export function worldView(lng = 76.6): { center: [number, number]; zoom: number } {
  const min = typeof window === 'undefined' ? 900 : Math.min(window.innerWidth, window.innerHeight)
  // Globe radius in px is 512 * 2^z / 2π; aim for a radius of ~48% of the short side.
  const zoom = Math.log2((0.48 * min * 2 * Math.PI) / 512)
  return { center: [lng, 14], zoom: Math.max(0.6, Math.min(2.6, zoom)) }
}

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
