import type { LatLon } from './geo'

/**
 * Google encoded polyline (precision 5), as the server sends plotted routes and GPS trails.
 * https://developers.google.com/maps/documentation/utilities/polylinealgorithm
 */
export function decodePolyline(encoded: string, precision = 5): LatLon[] {
  const factor = 10 ** precision
  const out: LatLon[] = []
  let i = 0, lat = 0, lon = 0
  const next = () => {
    let result = 0, shift = 0, b: number
    do {
      if (i >= encoded.length) throw new Error('Truncated polyline')
      b = encoded.charCodeAt(i++) - 63
      result |= (b & 0x1f) << shift
      shift += 5
    } while (b >= 0x20)
    return result & 1 ? ~(result >> 1) : result >> 1
  }
  while (i < encoded.length) {
    lat += next()
    lon += next()
    out.push({ lat: lat / factor, lon: lon / factor })
  }
  return out
}

export function encodePolyline(points: LatLon[], precision = 5): string {
  const factor = 10 ** precision
  let out = '', pLat = 0, pLon = 0
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1
    while (n >= 0x20) { out += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5 }
    out += String.fromCharCode(n + 63)
  }
  for (const p of points) {
    const lat = Math.round(p.lat * factor), lon = Math.round(p.lon * factor)
    put(lat - pLat); put(lon - pLon)
    pLat = lat; pLon = lon
  }
  return out
}
