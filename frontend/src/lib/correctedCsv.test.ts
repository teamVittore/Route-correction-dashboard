import { describe, expect, it } from 'vitest'
import { parseCorrectedCsv, UploadError } from './correctedCsv'
import { groupLedger } from './api/corrections'

const SAMPLE = [
  'route_id\troute_name\tstop_sequence\tlocation_id\tlocation_name\tcorrected_latitude\tcorrected_longitude',
  '199\tCHIRAYINKEEZHU MADATHARA\t0\t495\tCHIRAYINKEEZHU\t8.6688830\t76.7839200',
  '199\tCHIRAYINKEEZHU MADATHARA\t1\t502\tCHERUVALLIMUKKU\t8.6774530\t76.8005950',
  '199\tCHIRAYINKEEZHU MADATHARA\t2\t416\tATTINGAL\t8.7239330\t76.8181300',
  '199\tCHIRAYINKEEZHU MADATHARA\t3\t420\tALAMCODE\t8.7210460\t76.8102330',
].join('\r\n')

describe('parseCorrectedCsv', () => {
  it('reads the tab-separated Excel layout into upload rows', () => {
    const up = parseCorrectedCsv(SAMPLE, 'c.csv')
    expect(up.rows).toHaveLength(4)
    expect(up.rows[0]).toEqual({ location_id: 495, corrected_latitude: 8.668883, corrected_longitude: 76.78392 })
    expect(up.warnings).toEqual([])
  })

  it('reads comma-separated files and needs only location_id + corrected coordinates', () => {
    expect(parseCorrectedCsv(SAMPLE.replace(/\t/g, ',')).rows).toHaveLength(4)
    expect(parseCorrectedCsv('location_id,corrected_latitude,corrected_longitude\n495,8.66,76.78').rows).toEqual([{ location_id: 495, corrected_latitude: 8.66, corrected_longitude: 76.78 }])
  })

  it('skips bad rows and rejects files without the corrected columns', () => {
    const up = parseCorrectedCsv(SAMPLE + '\r\n199\tX\t4\t421\tY\tabc\t76.8')
    expect(up.rows).toHaveLength(4)
    expect(up.warnings).toHaveLength(1)
    expect(() => parseCorrectedCsv('location_id,latitude,longitude\n2,8,76')).toThrow(UploadError)
  })
})

describe('groupLedger', () => {
  it('groups rows per route with before / after', () => {
    const base = { district_id: 1, district_name: 'TVM', route_name: 'R', location_name: 'S' }
    const routes = groupLedger([
      { ...base, route_id: 2, stop_sequence: 1, location_id: 9, latitude: 8.7, longitude: 76.8, corrected_latitude: null, corrected_longitude: null },
      { ...base, route_id: 2, stop_sequence: 0, location_id: 8, latitude: 8.69, longitude: 76.8, corrected_latitude: 8.68, corrected_longitude: 76.8 },
      { ...base, route_id: 1, stop_sequence: 0, location_id: 7, latitude: 8.6, longitude: 76.7, corrected_latitude: null, corrected_longitude: null },
    ])
    expect(routes.map((r) => r.routeId)).toEqual([1, 2])
    expect(routes[1].stops.map((s) => s.seq)).toEqual([0, 1])
    expect(routes[1].moved).toHaveLength(1)
    expect(routes[1].maxShift).toBeGreaterThan(1000)
    expect(routes[1].districtName).toBe('TVM')
  })
})
