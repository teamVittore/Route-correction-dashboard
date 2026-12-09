import type { Mode, Screen } from '../store/ui'
import type { PlotSource } from '../store/ledger'

/**
 * Page addresses, so a refresh or a shared link opens the same view:
 *   /                            landing
 *   /recalibrate                 workspace, Fix stops
 *   /recalibrate/stop-order      workspace, Stop order
 *   /recalibrate/jobs            workspace, Jobs
 *   /ledger                      correction ledger (?district=7&route=199 keep the filters)
 *   /ledger?plot=route:199       ...with a route (or plot=district:7) plotted on the map
 */
export type Location = {
  screen: Screen
  mode: Mode
  ledger: { district: number | 'all'; route: number | 'all'; plot: PlotSource | null }
}

const MODE_PATH: Record<Mode, string> = { fix: '', order: '/stop-order', jobs: '/jobs' }

const id = (v: string | null) => {
  const n = Number(v)
  return v && Number.isInteger(n) && n > 0 ? n : null
}

export function parseLocation(pathname: string, search = ''): Location {
  const path = pathname.replace(/\/+$/, '').toLowerCase() || '/'
  const q = new URLSearchParams(search)
  const base: Location = { screen: 'landing', mode: 'fix', ledger: { district: 'all', route: 'all', plot: null } }

  if (path === '/recalibrate' || path.startsWith('/recalibrate/')) {
    const sub = path.slice('/recalibrate'.length)
    const mode = (Object.keys(MODE_PATH) as Mode[]).find((m) => MODE_PATH[m] === sub) ?? 'fix'
    return { ...base, screen: 'workspace', mode }
  }
  if (path === '/ledger') {
    const m = /^(route|district):(\d+)$/.exec(q.get('plot') ?? '')
    const plotId = m ? id(m[2]) : null
    return {
      ...base,
      screen: 'ledger',
      ledger: {
        district: id(q.get('district')) ?? 'all',
        route: id(q.get('route')) ?? 'all',
        plot: m && plotId ? { kind: m[1] as PlotSource['kind'], id: plotId } : null,
      },
    }
  }
  return base
}

export function formatLocation(l: Location): string {
  if (l.screen === 'workspace') return `/recalibrate${MODE_PATH[l.mode]}`
  if (l.screen === 'ledger') {
    const q = new URLSearchParams()
    if (l.ledger.district !== 'all') q.set('district', String(l.ledger.district))
    if (l.ledger.route !== 'all') q.set('route', String(l.ledger.route))
    if (l.ledger.plot) q.set('plot', `${l.ledger.plot.kind}:${l.ledger.plot.id}`)
    const s = q.toString().replace(/%3A/gi, ':')
    return s ? `/ledger?${s}` : '/ledger'
  }
  return '/'
}

export const PAGE_TITLE: Record<Screen, string> = {
  landing: 'Route Correction · Xplor',
  workspace: 'Recalibrate routes · Route Correction · Xplor',
  ledger: 'Correction ledger · Route Correction · Xplor',
}
