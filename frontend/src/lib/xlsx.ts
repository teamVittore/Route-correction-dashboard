/**
 * Reads the first sheet of an .xlsx workbook into rows of strings, with no library: an .xlsx is a
 * zip of XML files, unzipped here with the browser's DecompressionStream ('deflate-raw').
 *
 * Enough for plain data sheets (numbers, text, shared strings, inline strings, booleans).
 * Formulas give their cached value; dates come out as Excel serial numbers. Old binary .xls is
 * not supported (the caller asks for .xlsx or .csv).
 */

export class XlsxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XlsxError'
  }
}

type Entry = { name: string; method: number; compressedSize: number; offset: number }

function entries(buf: Uint8Array): Map<string, Entry> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  // End of central directory: the last 0x06054b50 within the final 64 KB + 22 bytes.
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new XlsxError('This is not an .xlsx file (no zip directory found).')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = new Map<string, Entry>()
  const dec = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new XlsxError('The .xlsx file is damaged (bad zip directory).')
    const method = dv.getUint16(p + 10, true)
    const compressedSize = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const offset = dv.getUint32(p + 42, true)
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen))
    out.set(name.replace(/^\/+/, ''), { name, method, compressedSize, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

async function readEntry(buf: Uint8Array, e: Entry): Promise<string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new XlsxError('The .xlsx file is damaged (bad zip entry).')
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true)
  const data = buf.slice(start, start + e.compressedSize)
  if (e.method === 0) return new TextDecoder().decode(data)
  if (e.method !== 8) throw new XlsxError(`The .xlsx file uses an unsupported compression (${e.method}).`)
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return await new Response(stream).text()
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, g: string) => {
    if (g[0] === '#') return String.fromCodePoint(g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10))
    return ENTITIES[g.toLowerCase()] ?? _m
  })
}

/** Text of every <t> inside a fragment (a shared string can be split into formatted runs). */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => unescapeXml(m[1] ?? '')).join('')

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

/** "AB" -> 27 (0-based column index). */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Path of the first sheet, from the workbook and its relationships (falls back to sheet1.xml). */
async function firstSheetPath(buf: Uint8Array, files: Map<string, Entry>): Promise<string> {
  const wb = files.get('xl/workbook.xml')
  const rels = files.get('xl/_rels/workbook.xml.rels')
  if (wb && rels) {
    const sheet = /<sheet\s[^>]*>/.exec(await readEntry(buf, wb))?.[0]
    const rid = sheet && (attr(sheet, 'r:id') ?? attr(sheet, 'id'))
    if (rid) {
      for (const m of (await readEntry(buf, rels)).matchAll(/<Relationship\s[^>]*>/g)) {
        if (attr(m[0], 'Id') !== rid) continue
        const target = attr(m[0], 'Target') ?? ''
        const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`
        if (files.has(path)) return path
      }
    }
  }
  const fallback = [...files.keys()].find((k) => /^xl\/worksheets\/sheet\d*\.xml$/.test(k))
  if (!fallback) throw new XlsxError('The workbook has no sheets.')
  return fallback
}

export async function readXlsx(data: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data)
  const files = entries(buf)
  const shared: string[] = []
  const ss = files.get('xl/sharedStrings.xml')
  if (ss) for (const m of (await readEntry(buf, ss)).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) shared.push(textOf(m[1] ?? ''))

  const sheet = await readEntry(buf, files.get(await firstSheetPath(buf, files))!)
  const rows: string[][] = []
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[0].slice(0, rm[0].indexOf('>') + 1), 'r'))
    const row: string[] = []
    let next = 0
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const open = `<c${cm[1]}>`
      const ref = attr(open, 'r')
      const col = ref ? colIndex(ref) : next
      next = col + 1
      const type = attr(open, 't')
      const body = cm[2] ?? ''
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
      let value = ''
      if (type === 's') value = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') value = textOf(body)
      else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : ''
      else value = v === undefined ? '' : unescapeXml(v)
      row[col] = value
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = ''
    // Keep blank rows in place so row numbers in messages match Excel.
    const at = Number.isInteger(r) && r > 0 ? r - 1 : rows.length
    while (rows.length < at) rows.push([])
    rows[at] = row
  }
  return rows
}
