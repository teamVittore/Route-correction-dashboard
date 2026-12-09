import { useEffect } from 'react'
import { useMap } from './MapProvider'
import { isSoftwareGl, prefersReducedMotion } from './camera'

/**
 * Slow survey-flight drift for the background map: a ~2 km loop with a gentle zoom breath and
 * a few degrees of bearing sway. Starts from wherever the camera is (after any running animation),
 * so it never jumps; stops in place when `active` turns false.
 */
export function useMapDrift(active: boolean) {
  const { map } = useMap()
  useEffect(() => {
    if (!map || !active || prefersReducedMotion()) return
    let raf = 0
    let cancelled = false
    const begin = () => {
      if (cancelled) return
      const base = map.getCenter()
      const baseZoom = map.getZoom()
      const baseBearing = map.getBearing()
      const start = performance.now()
      const w = (2 * Math.PI) / 110 // one loop every ~110 s
      const tick = (now: number) => {
        const t = (now - start) / 1000
        // Ease in over the first few seconds so the drift picks up rather than starts.
        const ramp = Math.min(1, t / 4)
        const e = ramp * ramp * (3 - 2 * ramp)
        map.jumpTo({
          center: [base.lng + e * 0.02 * Math.sin(w * t), base.lat + e * 0.012 * (1 - Math.cos(w * t))],
          zoom: baseZoom + e * 0.14 * Math.sin(w * 0.6 * t),
          bearing: baseBearing + e * 3.5 * Math.sin(w * 0.8 * t),
        })
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }
    // Let camera moves started in the same render (e.g. zooming back out) begin first, then wait for them.
    const timer = setTimeout(() => (map.isMoving() ? map.once('moveend', begin) : begin()), 80)
    return () => {
      cancelled = true
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      map.off('moveend', begin)
    }
  }, [map, active])
}

/**
 * Landing screen: the globe turns slowly (one revolution every ~2 minutes) and leans a few
 * degrees toward the pointer. Starts after any running camera move; stops in place when inactive.
 */
export function useGlobeSpin(active: boolean) {
  const { map } = useMap()
  useEffect(() => {
    if (!map || !active || prefersReducedMotion() || isSoftwareGl()) return
    let raf = 0
    let cancelled = false
    const pointer = { x: 0, y: 0 }
    const onPointer = (e: PointerEvent) => {
      pointer.x = e.clientX / window.innerWidth - 0.5
      pointer.y = e.clientY / window.innerHeight - 0.5
    }
    window.addEventListener('pointermove', onPointer, { passive: true })
    const begin = () => {
      if (cancelled) return
      const base = map.getCenter()
      const start = performance.now()
      let last = start
      let lng = base.lng
      const lean = { x: 0, y: 0 }
      const tick = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000)
        last = now
        const ramp = Math.min(1, (now - start) / 3000)
        const e = ramp * ramp * (3 - 2 * ramp)
        lng -= 3 * e * dt // degrees per second
        // Ease the lean toward the pointer so it never snaps.
        lean.x += (pointer.x - lean.x) * Math.min(1, dt * 2.5)
        lean.y += (pointer.y - lean.y) * Math.min(1, dt * 2.5)
        map.jumpTo({ center: [((lng + 540) % 360) - 180 - lean.x * 14 * e, base.lat + lean.y * 10 * e] })
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }
    const timer = setTimeout(() => (map.isMoving() ? map.once('moveend', begin) : begin()), 80)
    return () => {
      cancelled = true
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      map.off('moveend', begin)
      window.removeEventListener('pointermove', onPointer)
    }
  }, [map, active])
}
