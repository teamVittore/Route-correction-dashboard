import { describe, expect, it } from 'vitest'
import { decodePolyline, encodePolyline } from './polyline'

describe('polyline', () => {
  it('decodes the reference example', () => {
    // From Google's polyline algorithm documentation.
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      { lat: 38.5, lon: -120.2 },
      { lat: 40.7, lon: -120.95 },
      { lat: 43.252, lon: -126.453 },
    ])
  })

  it('round-trips Kerala coordinates', () => {
    const pts = [{ lat: 9.69047, lon: 76.33892 }, { lat: 9.70391, lon: 76.30904 }, { lat: 8.88583, lon: 76.59152 }]
    expect(decodePolyline(encodePolyline(pts))).toEqual(pts)
  })

  it('handles empty and truncated input', () => {
    expect(decodePolyline('')).toEqual([])
    expect(() => decodePolyline('_p~iF~ps|U_')).toThrow(/Truncated/)
  })
})
