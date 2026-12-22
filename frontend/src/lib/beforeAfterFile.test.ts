import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { FileReadError, parseBeforeAfterRows } from './beforeAfterFile'
import { readXlsx, XlsxError } from './xlsx'

const fixture = (name: string) => readFileSync(resolve(__dirname, '../../e2e/fixtures', name))
const csvRows = () => Papa.parse<string[]>(fixture('corrected-sample.csv').toString('utf8'), { skipEmptyLines: 'greedy' }).data

describe('corrected file from the route correction tool', () => {
  it('groups routes and finds the moved stops (CSV)', () => {
    const f = parseBeforeAfterRows(csvRows(), 'kochi_corrected.csv')
    expect(f.routes.map((r) => r.routeId)).toEqual([155, 3280, 3290])
    const r155 = f.routes[0]
    expect(r155.stops).toHaveLength(15)
    expect(r155.moved.map((s) => s.name)).toEqual(['MUNAMBAM KAVALA'])
    expect(r155.moved[0].from).toEqual({ lat: 10.17824, lon: 76.190318 })
    expect(r155.moved[0].to).toEqual({ lat: 10.1596, lon: 76.213667 })
    expect(Math.round(r155.maxShift)).toBeGreaterThan(3200)
    expect(f.routes[2].moved).toHaveLength(0)
    expect(f.checkedRoutes).toEqual(new Set([155, 3280]))
    const note = f.notes.get('155:13:472')
    expect(note).toEqual({ matchedPlace: 'Munambam Kavala', movedM: 3286, updatedAt: '2026-12-16T10:12:03+05:30' })
    expect(f.warnings).toEqual([])
  })

  it('reads the same data from the .xlsx', async () => {
    const rows = await readXlsx(fixture('corrected-sample.xlsx'))
    expect(rows[0].slice(0, 3)).toEqual(['route_id', 'route_name', 'stop_sequence'])
    const fromXlsx = parseBeforeAfterRows(rows, 'kochi_corrected.xlsx')
    const fromCsv = parseBeforeAfterRows(csvRows(), 'kochi_corrected.csv')
    expect(fromXlsx.routes).toEqual(fromCsv.routes)
    expect(fromXlsx.notes.get('3280:2:1559')?.matchedPlace).toBe('Mundakkal')
  })

  it('works without corrected columns or a sequence column', () => {
    const f = parseBeforeAfterRows([
      ['Route_ID', 'Location ID', 'Lat', 'Lng'],
      ['7', '11', '9.1', '76.1'],
      ['7', '12', '9.2', '76.2'],
      ['x', '13', '9.3', '76.3'],
    ], 'plain.csv')
    expect(f.hasCorrections).toBe(false)
    expect(f.routes[0].stops.map((s) => s.seq)).toEqual([0, 1])
    expect(f.warnings.join(' ')).toMatch(/1 row skipped.*No corrected_latitude/)
  })

  it('treats a half-filled corrected position as not moved', () => {
    const f = parseBeforeAfterRows([
      ['route_id', 'location_id', 'latitude', 'longitude', 'corrected_latitude', 'corrected_longitude'],
      ['7', '11', '9.1', '76.1', '9.15', ''],
      ['7', '12', '9.2', '76.2', '', ''],
    ], 'x.csv')
    expect(f.routes[0].moved).toHaveLength(0)
    expect(f.warnings[0]).toMatch(/incomplete or invalid corrected position/)
  })

  it('explains missing columns and non-workbooks', async () => {
    expect(() => parseBeforeAfterRows([['route_id', 'name'], ['1', 'a']], 'x.csv')).toThrow(FileReadError)
    expect(() => parseBeforeAfterRows([['route_id', 'name'], ['1', 'a']], 'x.csv')).toThrow(/Missing columns: location_id, latitude, longitude/)
    await expect(readXlsx(new TextEncoder().encode('not a zip at all, just text'))).rejects.toThrow(XlsxError)
  })
})
