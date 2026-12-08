import Papa from 'papaparse'
import { isValidCoord } from './geo'
import type { UploadRow } from './api/corrections'

/**
 * A file of stops that were already corrected elsewhere, e.g. saved from Excel:
 *
 *   route_id, route_name, stop_sequence, location_id, location_name, corrected_latitude, corrected_longitude
 *
 * Only location_id, corrected_latitude and corrected_longitude are used: the server sets the
 * corrected position on every route stop with that location_id. Other columns are ignored.
 * Comma, semicolon and tab separated files are accepted.
 */
export type CorrectedUpload = {
  fileName: string
  rows: UploadRow[]
  warnings: string[]
}

const REQUIRED = ['location_id', 'corrected_latitude', 'corrected_longitude'] as const

export class UploadError extends Error {
  constructor(message: string, public hint?: string) {
    super(message)
    this.name = 'UploadError'
  }
}

const norm = (h: string) => h.replace(/^﻿/, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
const isInt = (s: string) => /^-?\d+$/.test(s)

export function parseCorrectedCsv(text: string, fileName = 'corrected.csv'): CorrectedUpload {
  if (text.startsWith('PK\x03\x04')) {
    throw new UploadError('This looks like an Excel workbook (.xlsx).', 'In Excel use File → Save As → CSV (Comma delimited), then upload the .csv file.')
  }
  const all = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' }).data
  if (all.length === 0) throw new UploadError('The file is empty.')

  const head = all[0].map(norm)
  const at = (name: string) => head.indexOf(name)
  const missing = REQUIRED.filter((c) => at(c) < 0)
  if (missing.length) {
    throw new UploadError(
      `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`,
      'The file needs location_id, corrected_latitude and corrected_longitude columns.',
    )
  }
  const c = { locationId: at('location_id'), lat: at('corrected_latitude'), lon: at('corrected_longitude') }
  const cell = (row: string[], i: number) => (row[i] ?? '').trim()

  const rows: UploadRow[] = []
  let bad = 0
  for (const row of all.slice(1)) {
    const loc = cell(row, c.locationId)
    const lat = Number(cell(row, c.lat)), lon = Number(cell(row, c.lon))
    if (!isInt(loc) || !cell(row, c.lat) || !cell(row, c.lon) || !isValidCoord(lat, lon)) {
      bad++
      continue
    }
    rows.push({ location_id: Number(loc), corrected_latitude: lat, corrected_longitude: lon })
  }
  if (rows.length === 0) {
    throw new UploadError('No usable rows found.', 'Every row needs a whole-number location_id and valid corrected_latitude / corrected_longitude.')
  }
  const warnings: string[] = []
  if (bad) warnings.push(`${bad} row${bad > 1 ? 's' : ''} skipped in the file: missing or non-numeric location_id, or invalid corrected coordinates.`)
  return { fileName, rows, warnings }
}
