import type { Mode, Screen } from '../store/ui'
import type { PlotSource } from '../store/ledger'

/**
 * Page addresses, so a refresh or a shared link opens the same view:
 *   /                            landing
 *   /recalibrate                 workspace, Fix stops
 *   /recalibrate/stop-order      workspace, Stop order
 *   /new-stops                   New stops (potential stops from GPS trips): a feature, so its own address
 *   /recalibrate/jobs            workspace, Jobs
 *   /ledger                      correction ledger (?district=7&route=199 keep the filters)
 *   /ledger?plot=route:199       ...with a route (or plot=district:7) plotted on the map
 *   /before-after                a corrected file from the route correction tool, before and after (the file
 *                                is only in memory, so a refresh opens the empty screen)
 */
export type Location = {
  screen: Screen
  mode: Mode
  ledger: { district: number | 'all'; route: number | 'all'; plot: PlotSource | null }
}

/**
 * Full path of each workspace tool. A new feature gets its own top-level path (like /new-stops),
 * not a sub-path of /recalibrate; see CLAUDE.md. Fix / Stop order / Jobs predate that rule.
 */
const MODE_PATH: Record<Mode, string> = {
  fix: '/recalibrate',
  order: '/recalibrate/stop-order',
  stops: '/new-stops',
  jobs: '/recalibrate/jobs',
}

const id = (v: string | null) => {
  const n = Number(v)
  return v && Number.isInteger(n) && n > 0 ? n : null
}

export function parseLocation(pathname: string, search = ''): Location {
  const path = pathname.replace(/\/+$/, '').toLowerCase() || '/'
  const q = new URLSearchParams(search)
  const base: Location = { screen: 'landing', mode: 'fix', ledger: { district: 'all', route: 'all', plot: null } }

  const mode = (Object.keys(MODE_PATH) as Mode[]).find((m) => MODE_PATH[m] === path)
  if (mode) return { ...base, screen: 'workspace', mode }
  // Unknown /recalibrate/... sub-paths open Fix stops.
  if (path.startsWith('/recalibrate/')) return { ...base, screen: 'workspace', mode: 'fix' }
  if (path === '/before-after') return { ...base, screen: 'beforeAfter' }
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
  if (l.screen === 'workspace') return MODE_PATH[l.mode]
  if (l.screen === 'ledger') {
    const q = new URLSearchParams()
    if (l.ledger.district !== 'all') q.set('district', String(l.ledger.district))
    if (l.ledger.route !== 'all') q.set('route', String(l.ledger.route))
    if (l.ledger.plot) q.set('plot', `${l.ledger.plot.kind}:${l.ledger.plot.id}`)
    const s = q.toString().replace(/%3A/gi, ':')
    return s ? `/ledger?${s}` : '/ledger'
  }
  if (l.screen === 'beforeAfter') return '/before-after'
  return '/'
}

export const PAGE_TITLE: Record<Screen, string> = {
  landing: 'Route Correction · Xplor',
  workspace: 'Recalibrate routes · Route Correction · Xplor',
  ledger: 'Correction ledger · Route Correction · Xplor',
  beforeAfter: 'Before and after · Route Correction · Xplor',
}

/** Tools with their own address also get their own tab title. */
const MODE_TITLE: Partial<Record<Mode, string>> = {
  stops: 'New stops · Route Correction · Xplor',
}

export function pageTitle(l: Pick<Location, 'screen' | 'mode'>): string {
  return (l.screen === 'workspace' && MODE_TITLE[l.mode]) || PAGE_TITLE[l.screen]
}
