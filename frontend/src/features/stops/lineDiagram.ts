import type { PotentialStop } from '../../lib/api/endpoints'

type Stop = { lat: number; lon: number }

/** Where a new stop falls on the official stop sequence: after stop `after`, `t` (0–1) of the way to the next. */
export type Placement = { after: number; t: number }

/**
 * Place each new stop between the two consecutive official stops whose straight segment it is
 * closest to. Local equirectangular projection; plenty for a schematic line diagram.
 */
export function placeOnLine(stops: Stop[], found: PotentialStop[]): Placement[] {
  if (stops.length < 2) return found.map(() => ({ after: 0, t: 0 }))
  const lat0 = (stops.reduce((a, s) => a + s.lat, 0) / stops.length) * (Math.PI / 180)
  const kx = Math.cos(lat0)
  const xy = (lat: number, lon: number) => [lon * kx, lat] as const
  const pts = stops.map((s) => xy(s.lat, s.lon))

  return found.map((p) => {
    const [px, py] = xy(p.latitude, p.longitude)
    let best = { d: Infinity, after: 0, t: 0.5 }
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i]
      const [bx, by] = pts[i + 1]
      const dx = bx - ax, dy = by - ay
      const len2 = dx * dx + dy * dy
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
      const d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2
      if (d < best.d) best = { d, after: i, t }
    }
    // Keep the marker visibly between the two stations.
    return { after: best.after, t: Math.max(0.12, Math.min(0.88, best.t)) }
  })
}

/** 0–1 position along the whole line, for the compact strip. */
export function fraction(p: Placement, stopCount: number) {
  return stopCount > 1 ? (p.after + p.t) / (stopCount - 1) : 0
}
