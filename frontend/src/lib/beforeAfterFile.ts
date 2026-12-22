import Papa from 'papaparse'
import { groupLedger, stopKey, type CorrectedStopRow, type LedgerRoute } from './api/corrections'
import { isValidCoord } from './geo'
import { readXlsx, XlsxError } from './xlsx'

/**
 * A corrected file from the route correction tool (route_correction_tool/fix_stops.py), opened
 * only to look at it: nothing is sent anywhere or saved.
 *
 *   route_id, route_name, stop_sequence, location_id, location_name, latitude, longitude,
 *   corrected_latitude, corrected_longitude, moved_m, matched_place, updated_at, checked_at
 *
 * Needs route_id, location_id, latitude and longitude. Without corrected_latitude /
 * corrected_longitude every route is shown as it is (nothing moved).
 */

/** What the tool wrote about a moved stop, keyed by stopKey. */
export type StopNote = { matchedPlace: string | null; movedM: number | null; updatedAt: string | null }

export type BeforeAfterFile = {
  fileName: string
  routes: LedgerRoute[]
  notes: Map<string, StopNote>
  /** Routes the tool has checked (checked_at filled), when the file has that column. */
  checkedRoutes: Set<number> | null
  hasCorrections: boolean
  warnings: string[]
}

export class FileReadError extends Error {
  constructor(message: string, public hint?: string) {
    super(message)
    this.name = 'FileReadError'
  }
}

export const BEFORE_AFTER_ACCEPT = '.xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const norm = (h: string) => h.replace(/^﻿/, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
const ALIASES: Record<string, string[]> = {
  route_id: ['route_id', 'routeid', 'route'],
  route_name: ['route_name', 'routename'],
  stop_sequence: ['stop_sequence', 'stop_index', 'sequence', 'stop_order', 'seq'],
  location_id: ['location_id', 'locationid', 'stop_id'],
  location_name: ['location_name', 'stop_name', 'name'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lon', 'lng'],
  corrected_latitude: ['corrected_latitude', 'new_latitude'],
  corrected_longitude: ['corrected_longitude', 'new_longitude'],
  moved_m: ['moved_m'],
  matched_place: ['matched_place'],
  updated_at: ['updated_at'],
  checked_at: ['checked_at'],
  district_id: ['district_id'],
  district_name: ['district_name', 'district'],
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.trim()))

/** Excel stores dates as serial days since 1899-12-30; show those as a date and time. */
function dateText(s: string): string | null {
  const t = s.trim()
  if (!t) return null
  if (/^\d+(\.\d+)?$/.test(t)) {
    const ms = Math.round((Number(t) - 25569) * 86_400_000)
    const d = new Date(ms)
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') : t
  }
  return t
}

export function parseBeforeAfterRows(all: string[][], fileName: string): BeforeAfterFile {
  const headerAt = all.findIndex((r) => r.some((c) => c.trim() !== ''))
  if (headerAt < 0) throw new FileReadError('The file is empty.')
  const head = all[headerAt].map(norm)
  const col: Record<string, number> = {}
  for (const [key, names] of Object.entries(ALIASES)) col[key] = head.findIndex((h) => names.includes(h))

  const missing = ['route_id', 'location_id', 'latitude', 'longitude'].filter((k) => col[k] < 0)
  if (missing.length) {
    throw new FileReadError(
      `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`,
      'Open the file the route correction tool wrote (…_corrected.xlsx or .csv). It needs route_id, location_id, latitude and longitude, and corrected_latitude / corrected_longitude for the moved stops.',
    )
  }
  const cell = (row: string[], key: string) => (col[key] >= 0 ? String(row[col[key]] ?? '').trim() : '')
  const hasCorrections = col.corrected_latitude >= 0 && col.corrected_longitude >= 0

  const rows: CorrectedStopRow[] = []
  const raw: { row: CorrectedStopRow; moved: string; place: string; updated: string }[] = []
  const checked = col.checked_at >= 0 ? new Set<number>() : null
  const seqByRoute = new Map<number, number>()
  let skipped = 0
  let badCorrection = 0

  for (const r of all.slice(headerAt + 1)) {
    if (!r.some((c) => String(c ?? '').trim() !== '')) continue
    const routeId = num(cell(r, 'route_id'))
    const lat = num(cell(r, 'latitude')), lon = num(cell(r, 'longitude'))
    const loc = cell(r, 'location_id').replace(/\.0+$/, '')
    if (!Number.isInteger(routeId) || !loc || !isValidCoord(lat, lon)) { skipped++; continue }

    let clat = num(cell(r, 'corrected_latitude')), clon = num(cell(r, 'corrected_longitude'))
    if (Number.isNaN(clat) !== Number.isNaN(clon) || (!Number.isNaN(clat) && !isValidCoord(clat, clon))) {
      badCorrection++
      clat = NaN; clon = NaN
    }
    // Without a sequence column the file order is the stop order.
    const fileSeq = (seqByRoute.get(routeId) ?? -1) + 1
    seqByRoute.set(routeId, fileSeq)
    const seq = num(cell(r, 'stop_sequence'))
    const district = num(cell(r, 'district_id'))
    const row: CorrectedStopRow = {
      district_id: Number.isInteger(district) ? district : null,
      district_name: cell(r, 'district_name') || null,
      route_id: routeId,
      route_name: cell(r, 'route_name') || null,
      stop_sequence: Number.isFinite(seq) ? seq : fileSeq,
      location_id: Number(loc),
      location_name: cell(r, 'location_name') || null,
      latitude: lat,
      longitude: lon,
      corrected_latitude: Number.isNaN(clat) ? null : clat,
      corrected_longitude: Number.isNaN(clon) ? null : clon,
    }
    rows.push(row)
    raw.push({ row, moved: cell(r, 'moved_m'), place: cell(r, 'matched_place'), updated: cell(r, 'updated_at') })
    if (checked && cell(r, 'checked_at')) checked.add(routeId)
  }
  if (rows.length === 0) {
    throw new FileReadError('No usable rows found.', 'Every row needs a whole-number route_id, a location_id and a valid latitude / longitude.')
  }

  const notes = new Map<string, StopNote>()
  for (const { row, moved, place, updated } of raw) {
    if (row.corrected_latitude === null) continue
    const m = num(moved)
    notes.set(stopKey({ routeId: row.route_id, seq: Number(row.stop_sequence), locationId: String(row.location_id) }), {
      matchedPlace: place || null,
      movedM: Number.isFinite(m) ? m : null,
      updatedAt: dateText(updated),
    })
  }

  const warnings: string[] = []
  if (skipped) warnings.push(`${skipped} row${skipped > 1 ? 's' : ''} skipped: no route_id / location_id, or no valid latitude and longitude.`)
  if (badCorrection) warnings.push(`${badCorrection} row${badCorrection > 1 ? 's have' : ' has'} an incomplete or invalid corrected position; shown as not moved.`)
  if (!hasCorrections) warnings.push('No corrected_latitude / corrected_longitude columns: showing the routes as they are.')

  return { fileName, routes: groupLedger(rows), notes, checkedRoutes: checked, hasCorrections, warnings }
}

export async function readBeforeAfterFile(file: File): Promise<BeforeAfterFile> {
  const name = file.name
  if (/\.xls$/i.test(name)) {
    throw new FileReadError('Old Excel files (.xls) can\'t be read here.', 'Open it in Excel and save it as .xlsx or .csv.')
  }
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04
  let all: string[][]
  if (isZip || /\.xlsx$/i.test(name)) {
    try {
      all = await readXlsx(await file.arrayBuffer())
    } catch (e) {
      if (e instanceof XlsxError) throw new FileReadError(e.message, 'Save it from Excel as .xlsx or .csv and try again.')
      throw new FileReadError('Could not read this workbook.', 'Save it from Excel as .csv and try again.')
    }
  } else {
    const text = await file.text()
    all = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' }).data
  }
  return parseBeforeAfterRows(all, name)
}
