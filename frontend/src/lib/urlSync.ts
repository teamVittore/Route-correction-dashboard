import { useUi } from '../store/ui'
import { useLedger, type PlotSource } from '../store/ledger'
import { formatLocation, PAGE_TITLE, parseLocation, type Location } from './route'

/**
 * Keeps the address bar and the app in step. The stores stay the source of truth:
 *  - state -> URL: changing screen, workspace mode or the ledger plot adds a history entry
 *    (so Back works); changing a ledger filter only replaces the current one.
 *  - URL -> state: on start (refresh / shared link) and on Back / Forward.
 * A plot named in the URL waits until the ledger's route list has loaded.
 */
let pendingPlot: PlotSource | null = null
let applying = false

const samePlot = (a: PlotSource | null, b: PlotSource | null) => a?.kind === b?.kind && a?.id === b?.id

function current(): Location {
  const ui = useUi.getState()
  const lg = useLedger.getState()
  return {
    screen: ui.screen,
    mode: ui.mode,
    ledger: { district: lg.district, route: lg.route, plot: lg.plotted?.source ?? pendingPlot },
  }
}

function here() {
  return parseLocation(window.location.pathname, window.location.search)
}

function write(force: 'push' | 'replace' | null = null) {
  if (applying) return
  const next = current()
  document.title = PAGE_TITLE[next.screen]
  const url = formatLocation(next)
  if (url === window.location.pathname + window.location.search) return
  const prev = here()
  const push = force ? force === 'push' : prev.screen !== next.screen || prev.mode !== next.mode || !samePlot(prev.ledger.plot, next.ledger.plot)
  window.history[push ? 'pushState' : 'replaceState'](null, '', url + window.location.hash)
}

/** Plot what the URL asked for once the ledger can (its route list is needed for titles). */
function tryPendingPlot() {
  const p = pendingPlot
  if (!p) return
  const lg = useLedger.getState()
  if (useUi.getState().screen !== 'ledger') { pendingPlot = null; return }
  if (lg.status === 'unavailable' || lg.status === 'error') { pendingPlot = null; write('replace'); return }
  if (lg.status !== 'ready') return
  pendingPlot = null
  void (p.kind === 'route' ? lg.plotRoute(p.id) : lg.plotDistrict(p.id))
}

function apply(l: Location) {
  applying = true
  try {
    useUi.setState({ screen: l.screen, mode: l.mode })
    const lg = useLedger.getState()
    // Set directly: setFilter checks the route against the list, which may not have loaded yet.
    useLedger.setState({ district: l.ledger.district, route: l.ledger.route })
    if (!l.ledger.plot) {
      pendingPlot = null
      if (lg.plotted) lg.plot(null)
    } else if (!samePlot(l.ledger.plot, lg.plotted?.source ?? null)) {
      pendingPlot = l.ledger.plot
    }
  } finally {
    applying = false
  }
  tryPendingPlot()
}

let installed = false
export function installUrlSync() {
  if (installed || typeof window === 'undefined') return
  installed = true
  apply(here())
  write('replace') // tidy unknown paths and bad parameters

  useUi.subscribe((s, prev) => { if (s.screen !== prev.screen || s.mode !== prev.mode) write() })
  useLedger.subscribe((s, prev) => {
    if (s.status !== prev.status) tryPendingPlot()
    if (s.district !== prev.district || s.route !== prev.route || s.plotted?.source !== prev.plotted?.source) write()
  })
  window.addEventListener('popstate', () => {
    apply(here())
    write('replace')
  })
}
