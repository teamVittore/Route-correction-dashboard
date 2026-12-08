/**
 * Mock network around Kollam, Kerala. Coordinates are approximate and for demo only.
 * A handful of stops are deliberately misplaced and two routes have stops out of order,
 * so both tools have something to find.
 */
type S = { id: number; name: string; lat: number; lon: number }

const STOPS: S[] = [
  { id: 1501, name: 'KOLLAM KSRTC', lat: 8.88583, lon: 76.59152 },
  { id: 1323, name: 'CHINNAKKADA', lat: 8.8876647, lon: 76.5870376 },
  { id: 2615, name: 'COLLECTORATE JUNCTION', lat: 8.893218, lon: 76.575158 },
  { id: 1610, name: 'RAMANKULANGARA', lat: 8.90651, lon: 76.57452 },
  { id: 1611, name: 'KAVANAD', lat: 8.91602, lon: 76.56498 },
  { id: 1612, name: 'SAKTHIKULANGARA', lat: 8.92903, lon: 76.55548 },
  { id: 1613, name: 'NEENDAKARA', lat: 8.94208, lon: 76.54401 },
  { id: 1614, name: 'KMML', lat: 8.96902, lon: 76.53803 },
  { id: 1615, name: 'CHAVARA', lat: 8.98503, lon: 76.53398 },
  { id: 1616, name: 'PANMANA', lat: 9.00704, lon: 76.53502 },
  { id: 1617, name: 'EDAPPALLIKOTTA', lat: 9.02203, lon: 76.53601 },
  { id: 1618, name: 'VAVVAKKAVU', lat: 9.04012, lon: 76.53507 },
  { id: 1619, name: 'KARUNAGAPPALLY', lat: 9.05904, lon: 76.53402 },
  { id: 1558, name: 'KOCHUVILAMOODU', lat: 8.8766984, lon: 76.5925416 },
  { id: 1559, name: 'MUNDAKKAL', lat: 8.8659834, lon: 76.6094997 },
  { id: 2612, name: 'ERAVIPURAM', lat: 8.867273, lon: 76.6233 },
  { id: 1561, name: 'THANNI', lat: 8.8392976, lon: 76.6334046 },
  { id: 1620, name: 'PALLIMUKKU', lat: 8.87052, lon: 76.60451 },
  { id: 1621, name: 'THATTAMALA', lat: 8.86003, lon: 76.63902 },
  { id: 1622, name: 'KOTTIYAM', lat: 8.86502, lon: 76.66903 },
  { id: 1623, name: 'MYLAKKAD', lat: 8.85304, lon: 76.69502 },
  { id: 1624, name: 'CHATHANNOOR', lat: 8.85802, lon: 76.72004 },
  { id: 1625, name: 'PARIPPALLY', lat: 8.81703, lon: 76.75201 },
  { id: 1626, name: 'MAYYANAD', lat: 8.83702, lon: 76.65603 },
  { id: 1627, name: 'PARAVUR', lat: 8.81501, lon: 76.66802 },
  { id: 1628, name: 'POZHIKKARA', lat: 8.80203, lon: 76.68004 },
  { id: 1629, name: 'ASRAMAM', lat: 8.89402, lon: 76.59401 },
  { id: 1630, name: 'KADAPPAKADA', lat: 8.89603, lon: 76.60802 },
  { id: 1631, name: 'KARIKODE', lat: 8.90204, lon: 76.62403 },
  { id: 1632, name: 'KILIKOLLUR', lat: 8.91403, lon: 76.64104 },
  { id: 1633, name: 'CHANDANATHOPE', lat: 8.92902, lon: 76.65603 },
  { id: 1634, name: 'ELAMPALLOOR', lat: 8.94503, lon: 76.66502 },
  { id: 1635, name: 'KUNDARA', lat: 8.95803, lon: 76.67804 },
  { id: 1636, name: 'EZHUKONE', lat: 8.98302, lon: 76.71803 },
  { id: 1637, name: 'KOTTARAKKARA', lat: 9.00104, lon: 76.77202 },
  { id: 1638, name: 'AYATHIL', lat: 8.88903, lon: 76.63302 },
  { id: 1639, name: 'UMAYANALLOOR', lat: 8.88502, lon: 76.65503 },
  { id: 1640, name: 'KANNANALLOOR', lat: 8.89703, lon: 76.66904 },
  { id: 1641, name: 'KADAVOOR', lat: 8.91502, lon: 76.60003 },
  { id: 1642, name: 'ANCHALUMOODU', lat: 8.93003, lon: 76.60502 },
  { id: 1643, name: 'PERINAD', lat: 8.94502, lon: 76.62003 },
]

/** location_id → wrong coordinates written into the sample CSV. */
const MISPLACED: Record<number, [number, number]> = {
  1611: [8.94803, 76.61204], // KAVANAD: ~6 km inland of the coastal road
  1623: [8.80531, 76.69502], // MYLAKKAD: latitude typo (8.8530 → 8.8053)
  1632: [8.90204, 76.62403], // KILIKOLLUR: duplicate of KARIKODE
  1636: [9.10303, 76.70104], // EZHUKONE: namesake far to the north
  1627: [8.81501, 76.61684], // PARAVUR: in the sea
  1617: [9.02203, 76.59604], // EDAPPALLIKOTTA: shifted ~6.6 km east
  1642: [8.90303, 76.65004], // ANCHALUMOODU: transposed digits
}

type R = { id: number; name: string; stops: number[] }

const ROUTES: R[] = [
  { id: 3280, name: 'Thanni – Collectorate', stops: [1561, 2612, 1559, 1558, 1323, 2615] },
  { id: 3281, name: 'Kollam – Karunagappally', stops: [1501, 1323, 2615, 1610, 1611, 1612, 1613, 1614, 1615, 1616, 1617, 1618, 1619] },
  // PANMANA and CHAVARA swapped (order error)
  { id: 3282, name: 'Karunagappally – Kollam', stops: [1619, 1618, 1617, 1615, 1616, 1614, 1613, 1612, 1611, 1610, 2615, 1323, 1501] },
  { id: 3283, name: 'Kollam – Parippally', stops: [1501, 1323, 1558, 1620, 2612, 1621, 1622, 1623, 1624, 1625] },
  { id: 3284, name: 'Kollam – Pozhikkara (coastal)', stops: [1501, 1558, 1559, 2612, 1561, 1626, 1627, 1628] },
  // KUNDARA and ELAMPALLOOR swapped (order error)
  { id: 3285, name: 'Kollam – Kottarakkara', stops: [1501, 1629, 1630, 1631, 1632, 1633, 1635, 1634, 1636, 1637] },
  { id: 3286, name: 'Kollam – Kannanalloor', stops: [1323, 1629, 1630, 1631, 1638, 1639, 1640] },
  { id: 3287, name: 'Kollam – Kundara via Perinad', stops: [1501, 1629, 1641, 1642, 1643, 1634, 1635] },
  { id: 3288, name: 'City Circular', stops: [1501, 1323, 2615, 1629, 1630, 1620, 1558] },
  { id: 3289, name: 'Kottiyam – Karunagappally', stops: [1622, 1621, 2612, 1559, 1558, 1323, 2615, 1610, 1612, 1613, 1615, 1617, 1619] },
  { id: 3290, name: 'Mayyanad – Kundara', stops: [1626, 1561, 1621, 1638, 1631, 1632, 1633, 1634, 1635] },
  { id: 3291, name: 'Chathannoor – Kollam', stops: [1624, 1623, 1622, 1639, 1638, 1630, 1629, 1501] },
]

export const SAMPLE_FILE_NAME = 'kollam_routes_sample.csv'

/** Location IDs that are wrong in the sample (used by tests). */
export const SAMPLE_MISPLACED_IDS = Object.keys(MISPLACED)
export const SAMPLE_REORDERED_ROUTES = ['3282', '3285']

export function buildSampleCsv(): string {
  const byId = new Map(STOPS.map((s) => [s.id, s]))
  const lines = ['route_id,route_name,stop_sequence,location_id,location_name,latitude,longitude']
  for (const r of ROUTES) {
    r.stops.forEach((sid, i) => {
      const s = byId.get(sid)!
      const [lat, lon] = MISPLACED[sid] ?? [s.lat, s.lon]
      const name = r.name.includes(',') ? `"${r.name}"` : r.name
      lines.push(`${r.id},${name},${i + 1},${s.id},${s.name},${lat},${lon}`)
    })
  }
  return lines.join('\r\n') + '\r\n'
}

/**
 * Rows shaped like the proposed route_stop_corrections table (docs/sql/route_stop_corrections.sql):
 * every route with a planted misplaced stop, with that stop's true position as the correction.
 */
export function buildSampleCorrectedRows() {
  const byId = new Map(STOPS.map((s) => [s.id, s]))
  const rows = []
  for (const r of ROUTES) {
    if (!r.stops.some((sid) => MISPLACED[sid])) continue
    for (const [i, sid] of r.stops.entries()) {
      const s = byId.get(sid)!
      const wrong = MISPLACED[sid]
      const [lat, lon] = wrong ?? [s.lat, s.lon]
      rows.push({
        district_id: 999,
        district_name: 'KOLLAM (SAMPLE)',
        route_id: r.id,
        route_name: r.name,
        stop_sequence: i + 1,
        location_id: s.id,
        location_name: s.name,
        latitude: lat,
        longitude: lon,
        corrected_latitude: wrong ? s.lat : null,
        corrected_longitude: wrong ? s.lon : null,
      })
    }
  }
  return rows
}
