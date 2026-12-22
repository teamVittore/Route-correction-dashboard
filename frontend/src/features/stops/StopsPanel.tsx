import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import clsx from 'clsx'
import Papa from 'papaparse'
import {
  AlertCircle, ArrowLeft, BookCheck, CircleCheck, Download, ExternalLink, Flame, ListOrdered, LoaderCircle, MapPinPlus, Radar,
  RefreshCw, Route as RouteIcon, Search, SlidersHorizontal, Square, Waypoints,
} from 'lucide-react'
import { DEFAULT_POTENTIAL_OPTIONS, usePotential, type PotentialResult } from '../../store/potential'
import { hasToken, useSession } from '../../store/session'
import { useUi } from '../../store/ui'
import { SidePanel } from '../../components/SidePanel'
import { Badge, Button, Field, Progress, SectionTitle, Switch } from '../../components/ui'
import { Select } from '../../components/Select'
import { downloadText } from '../../lib/csv'
import { haversine } from '../../lib/geo'
import type { PotentialStop, PotentialStopsOptions, PotentialStopsResponse, ScanRoute, ScanRouteDetail } from '../../lib/api/endpoints'
import type { FriendlyError } from '../../lib/api/errors'
import { fraction, placeOnLine } from './lineDiagram'
import { FirebaseTrails } from './FirebaseTrails'
import { daysAgo, metres, toNsStops, type NsStop } from './shared'

/**
 * Third workspace tool: stops the buses actually make that are not on the route's stop list.
 * Works on its own route list (corrected routes with trips), not on routes loaded in Recalibrate.
 */
export function StopsPanel() {
  const session = useSession()
  const connected = hasToken(session)
  const loadRoutes = usePotential((s) => s.loadRoutes)
  const selectedId = usePotential((s) => s.selectedId)
  useEffect(() => { if (connected) void loadRoutes() }, [connected, session.mock, loadRoutes])
  return selectedId ? <RouteDetail routeId={selectedId} /> : <RouteList connected={connected} />
}

function statusOf(r: PotentialResult | undefined) {
  if (!r) return { tone: 'neutral' as const, label: 'Not scanned' }
  if (r.status === 'loading') return { tone: 'brand' as const, label: 'Scanning…' }
  if (r.status === 'error') return { tone: 'bad' as const, label: 'Error' }
  const n = r.data.potential_stops.length
  return n ? { tone: 'warn' as const, label: `${n} new` } : { tone: 'ok' as const, label: 'None found' }
}

function RouteList({ connected }: { connected: boolean }) {
  const [q, setQ] = useState('')
  const { routes, district, setDistrict, selectRoute, results, batch, scanAll, stopBatch, loadRoutes } = usePotential()
  const session = useSession()
  const all = useMemo(() => (routes.status === 'ready' ? routes.data : []), [routes])

  const districts = useMemo(() => {
    const m = new Map<number, string>()
    for (const r of all) if (r.district_id) m.set(r.district_id, r.district_name ?? `District ${r.district_id}`)
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [all])
  const inDistrict = useMemo(() => (district === 'all' ? all : all.filter((r) => r.district_id === district)), [all, district])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return inDistrict
    return inDistrict.filter((r) => String(r.route_id).includes(s) || (r.route_name ?? '').toLowerCase().includes(s))
  }, [q, inDistrict])

  const summary = useMemo(() => {
    let found = 0, withNew = 0, clean = 0, err = 0
    for (const r of inDistrict) {
      const x = results[r.route_id]
      if (x?.status === 'done') {
        const n = x.data.potential_stops.length
        if (n) { withNew++; found += n } else clean++
      } else if (x?.status === 'error') err++
    }
    return { found, withNew, clean, err, scanned: withNew + clean + err }
  }, [inDistrict, results])

  return (
    <SidePanel
      panelKey="stops-list"
      label="New stops"
      accent="warn"
      tag={<><Radar className="size-3.5" aria-hidden />New stops · GPS scan</>}
      eyebrow="Recommendation only · nothing is changed"
      title="Where do buses stop off the list?"
      icon={<MapPinPlus className="size-5" />}
      footer={
        batch?.running ? (
          <div className="space-y-3">
            <div className="flex justify-between text-xs text-ink-2 tabular"><span>Scanning route {Math.min(batch.done + 1, batch.total)} of {batch.total}</span><span>{Math.round((batch.done / batch.total) * 100)}%</span></div>
            <Progress value={(batch.done / batch.total) * 100} indeterminate label="Network scan progress" />
            <Button variant="danger" className="w-full" icon={<Square className="size-3.5" />} onClick={stopBatch}>Stop scanning</Button>
          </div>
        ) : (
          <button
            onClick={connected ? () => void scanAll(filtered.map((r) => r.route_id)) : () => session.set({ connectOpen: true })}
            disabled={connected && !filtered.length}
            data-testid="scan-all"
            className="flex h-11 w-full items-center justify-center gap-2 rounded-[2px] bg-warn text-sm font-semibold text-paper transition-[filter] hover:brightness-110 disabled:opacity-50"
          >
            <Radar className="size-4" aria-hidden />
            {!connected ? 'Connect to start' : filtered.length ? `Scan ${filtered.length === all.length ? 'all ' : ''}${filtered.length} route${filtered.length === 1 ? '' : 's'}` : 'No routes to scan'}
          </button>
        )
      }
    >
      <HowItWorks />

      <div className="mt-5 grid grid-cols-3 border border-rule-strong">
        <SummaryTile tone="warn" value={summary.scanned ? summary.found : '–'} label={summary.withNew ? `New on ${summary.withNew} route${summary.withNew === 1 ? '' : 's'}` : 'New stops'} />
        <SummaryTile tone="ok" value={summary.scanned ? summary.clean : '–'} label="Routes clean" />
        <SummaryTile tone="neutral" value={`${summary.scanned}/${inDistrict.length}`} label="Scanned" />
      </div>

      {!connected ? (
        <EmptyNote icon={<Radar className="size-5" />} title="Connect to list routes">
          New stops reads routes, trips and GPS from the internal server.
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => session.set({ connectOpen: true })}>Open connection settings</Button>
        </EmptyNote>
      ) : routes.status === 'error' ? (
        <ErrorNote error={routes.error} onRetry={() => void loadRoutes(true)} />
      ) : routes.status !== 'ready' ? (
        <div className="mt-5 space-y-2" role="status" aria-label="Loading routes">
          {[0, 1, 2, 3].map((i) => <div key={i} className="hatch h-[58px] border border-rule" />)}
        </div>
      ) : all.length === 0 ? (
        <EmptyNote icon={<BookCheck className="size-5" />} title="No routes are ready to scan">
          A route shows up here once it has at least one corrected stop in the correction ledger and
          two or more completed trips.
          <Button size="sm" variant="secondary" className="mt-3" icon={<BookCheck className="size-3.5" />} onClick={() => useUi.getState().setScreen('ledger')}>Open the ledger</Button>
        </EmptyNote>
      ) : (
        <>
          <div className="mt-4 flex items-start gap-2 text-[11.5px] leading-snug text-ink-3">
            <CircleCheck className="mt-px size-3.5 shrink-0 text-ok" aria-hidden />
            <span>Routes with corrected stops and 2+ completed trips. Scans use the corrected stop positions.</span>
          </div>
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
            <Select
              label="District"
              value={district === 'all' ? 0 : district}
              onChange={(v) => setDistrict(v === 0 ? 'all' : v)}
              options={[{ value: 0, label: `All districts (${all.length})` }, ...districts.map(([id, name]) => ({ value: id, label: `${name} (${all.filter((r) => r.district_id === id).length})` }))]}
              testId="ns-district"
            />
            <div className="flex items-center gap-2 rounded-[2px] border border-rule-strong bg-paper px-2.5 focus-within:border-warn">
              <Search className="size-4 shrink-0 text-ink-3" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Route name or ID"
                aria-label="Search routes"
                className="h-9 w-full min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-3 outline-none focus-visible:outline-none"
              />
            </div>
          </div>

          <div className="mt-4">
            <SectionTitle aside={
              <button onClick={() => void loadRoutes(true)} className="flex items-center gap-1 text-[11px] text-ink-3 hover:text-ink" title="Reload the list">
                <RefreshCw className="size-3" aria-hidden />{filtered.length}
              </button>
            }>Routes</SectionTitle>
          </div>
          <ul className="space-y-2">
            {filtered.map((r) => <RouteRow key={r.route_id} r={r} res={results[r.route_id]} onOpen={() => selectRoute(r.route_id)} />)}
            {filtered.length === 0 && <li className="py-6 text-center text-xs text-ink-3">No routes match "{q}".</li>}
          </ul>
        </>
      )}
    </SidePanel>
  )
}

function RouteRow({ r, res, onOpen }: { r: ScanRoute; res: PotentialResult | undefined; onOpen: () => void }) {
  const st = statusOf(res)
  const done = res?.status === 'done' ? res.data : null
  const found = done?.potential_stops ?? []
  const stops = useMemo(() => (done ? toNsStops(done.stops) : []), [done])
  return (
    <li>
      <button
        onClick={onOpen}
        className={clsx(
          'group w-full border px-3 py-2.5 text-left transition-colors hover:border-warn',
          found.length ? 'border-warn/50 bg-[color-mix(in_oklab,var(--warn)_6%,transparent)]' : 'border-rule',
        )}
        data-testid={`route-${r.route_id}`}
      >
        <span className="flex items-center gap-2.5">
          <span className="shrink-0 font-mono text-[11px] text-ink-3">#{r.route_id}</span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{r.route_name ?? `Route ${r.route_id}`}</span>
          <Badge tone={st.tone} icon={res?.status === 'loading' ? <LoaderCircle className="size-3 animate-spin" /> : undefined}>{st.label}</Badge>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-3 tabular">
          <span><b className="font-semibold text-mark">{r.corrected_count}</b>/{r.stop_count} stops corrected</span>
          <span className="inline-flex items-center gap-1"><Flame className="size-3 text-fire" aria-hidden />{r.trip_count} trips</span>
          <span>last {daysAgo(r.last_trip_date)}</span>
        </span>
        {stops.length > 1 && <LineStrip stops={stops} found={found} className="mt-2" />}
      </button>
    </li>
  )
}

/** Three-step explainer, so this tool reads differently from Recalibrate at a glance. */
function HowItWorks() {
  const steps: [ReactNode, string, string][] = [
    [<RouteIcon className="size-4" key="i" />, 'Recent trips', 'Firebase GPS trails of the latest completed trips'],
    [<Waypoints className="size-4" key="i" />, 'Where buses wait', 'Places many trips stopped at'],
    [<MapPinPlus className="size-4" key="i" />, 'Not on the list', `More than ${metres(DEFAULT_POTENTIAL_OPTIONS.stopDistanceM)} from every corrected stop`],
  ]
  return (
    <ol className="grid grid-cols-3 gap-2">
      {steps.map(([icon, title, text], i) => (
        <li key={title} className="relative">
          <span className="flex items-center gap-1.5 text-warn">
            {icon}
            {i < steps.length - 1 && <span className="h-px flex-1 border-t border-dashed border-warn/60" aria-hidden />}
          </span>
          <span className="mt-1.5 block text-[12px] font-semibold leading-tight text-ink">{title}</span>
          <span className="mt-0.5 block text-[11px] leading-snug text-ink-3">{text}</span>
        </li>
      ))}
    </ol>
  )
}

function SummaryTile({ tone, value, label }: { tone: 'ok' | 'warn' | 'neutral'; value: ReactNode; label: string }) {
  return (
    <div className="border-r border-rule px-3 py-2.5 last:border-r-0">
      <div className={clsx('cond text-[24px] font-semibold leading-none tabular', tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : 'text-ink')}>{value}</div>
      <div className="mt-1 text-[11px] leading-tight text-ink-3">{label}</div>
    </div>
  )
}

function EmptyNote({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="mt-5 flex flex-col items-start border border-dashed border-rule-strong p-4">
      <span className="text-warn">{icon}</span>
      <p className="mt-2 text-sm font-semibold text-ink">{title}</p>
      <div className="mt-1 flex flex-col items-start text-[12.5px] leading-relaxed text-ink-2">{children}</div>
    </div>
  )
}

function ErrorNote({ error, onRetry }: { error: FriendlyError; onRetry?: () => void }) {
  const session = useSession()
  return (
    <div className="mt-5 border-l-2 border-bad py-1 pl-4" role="alert">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink"><AlertCircle className="size-4 text-bad" />{error.title}</p>
      <p className="mt-1 text-[13px] text-ink-2">{error.message}</p>
      <div className="mt-3 flex gap-2">
        {onRetry && error.action !== 'reconnect' && <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>Try again</Button>}
        {error.action === 'reconnect' && <Button size="sm" variant="secondary" onClick={() => session.set({ connectOpen: true })}>Open connection settings</Button>}
      </div>
    </div>
  )
}

/** The route as a straight line: stops as ticks, new stops as amber dots where they fall. */
function LineStrip({ stops, found, className }: { stops: NsStop[]; found: PotentialStop[]; className?: string }) {
  const places = useMemo(() => placeOnLine(stops, found), [stops, found])
  const n = stops.length
  return (
    <span className={clsx('relative block h-3', className)} aria-hidden>
      <span className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-ink-3/50" />
      {stops.map((_, i) => (
        <span key={i} className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-ink-2" style={{ left: `${n > 1 ? (i / (n - 1)) * 100 : 0}%` }} />
      ))}
      {places.map((p, i) => (
        <span
          key={i}
          className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-warn"
          style={{ left: `${fraction(p, n) * 100}%` }}
        />
      ))}
    </span>
  )
}

type Tab = 'line' | 'trails'

function RouteDetail({ routeId }: { routeId: number }) {
  const { selectRoute, results, scan, batch, focused, focus, details, trails } = usePotential()
  const summary = usePotential((s) => (s.routes.status === 'ready' ? s.routes.data.find((r) => r.route_id === routeId) : undefined))
  const session = useSession()
  const connected = hasToken(session)
  const [showOptions, setShowOptions] = useState(false)
  const [tab, setTab] = useState<Tab>('line')
  const detail = details[routeId]
  const info = detail?.status === 'ready' ? detail.data : null
  const res = results[routeId]
  const done = res?.status === 'done' ? res : null
  const loading = res?.status === 'loading'
  const found = useMemo(() => done?.data.potential_stops ?? [], [done])
  const stops = useMemo(() => (done ? toNsStops(done.data.stops) : info ? toNsStops(info.stops) : []), [done, info])
  const corrected = stops.filter((s) => s.corrected).length
  const name = info?.route_name ?? summary?.route_name ?? `Route ${routeId}`
  const trailCount = trails.routeId === routeId ? trails.shown.length : 0

  return (
    <SidePanel
      panelKey={`stops-${routeId}`}
      label={`Route ${routeId} new stops`}
      accent="warn"
      tag={<><Radar className="size-3.5" aria-hidden />New stops · Route #{routeId}</>}
      eyebrow={
        stops.length
          ? `${info?.district_name ? `${info.district_name} · ` : ''}${stops.length} stops · ${corrected} corrected${done ? ` · ${done.data.trips_used} trips read` : ''}`
          : info?.district_name ?? 'Loading route…'
      }
      title={name}
      icon={<MapPinPlus className="size-5" />}
      actions={
        <>
          <button
            onClick={() => setShowOptions((v) => !v)}
            aria-expanded={showOptions}
            className={clsx('flex size-8 items-center justify-center rounded-[2px] text-ink-2 hover:bg-mark-soft hover:text-ink', showOptions && 'bg-mark-soft text-ink')}
            aria-label="Scan settings"
            title="Scan settings"
          >
            <SlidersHorizontal className="size-3.5" />
          </button>
          <button onClick={() => selectRoute(null)} className="flex h-8 items-center gap-1 rounded-[2px] px-2 text-xs font-medium text-ink-2 hover:bg-mark-soft hover:text-ink" aria-label="Back to all routes">
            <ArrowLeft className="size-3.5" />All
          </button>
        </>
      }
      footer={
        <div className="space-y-2">
          <button
            onClick={connected ? () => void scan(routeId) : () => session.set({ connectOpen: true })}
            disabled={batch?.running || loading || !info}
            data-testid="scan-route"
            className={clsx(
              'flex h-11 w-full items-center justify-center gap-2 rounded-[2px] text-sm font-semibold transition-[filter] disabled:opacity-60',
              done ? 'border border-warn text-warn hover:bg-[color-mix(in_oklab,var(--warn)_8%,transparent)]' : 'bg-warn text-paper hover:brightness-110',
            )}
          >
            {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Radar className="size-4" aria-hidden />}
            {loading ? 'Reading GPS trails…' : !connected ? 'Connect to start' : done ? 'Scan again' : `Scan latest ${usePotential.getState().options.tripCount} trips`}
          </button>
          {found.length > 0 && done && (
            <Button size="sm" variant="secondary" className="w-full" icon={<Download className="size-3.5" />} onClick={() => exportCsv(name, done.data)}>
              Export {found.length} stop{found.length === 1 ? '' : 's'} as CSV
            </Button>
          )}
        </div>
      }
    >
      {showOptions && <ScanOptions />}

      {detail?.status === 'error' && <div className="mb-5 -mt-5"><ErrorNote error={detail.error} onRetry={() => { usePotential.setState((s) => { const { [routeId]: _d, ...rest } = s.details; void _d; return { details: rest, selectedId: null } }); selectRoute(routeId) }} /></div>}

      {loading && (
        <div className="mb-5 border border-warn/60 p-4" role="status">
          <p className="text-sm font-medium text-ink">Reading GPS trails from Firebase…</p>
          <p className="mt-1 text-xs text-ink-3">The trips are clustered to find where buses wait. This can take a minute.</p>
          <div className="mt-3"><Progress value={35} indeterminate label="Finding new stops" /></div>
        </div>
      )}

      {res?.status === 'error' && (
        <div className="mb-5 border-l-2 border-bad py-1 pl-4" role="alert">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink"><AlertCircle className="size-4 text-bad" />{res.error.title}</p>
          <p className="mt-1 text-[13px] text-ink-2">{res.error.message}</p>
          {res.error.action === 'reconnect' && <Button size="sm" variant="secondary" className="mt-3" onClick={() => session.set({ connectOpen: true })}>Open connection settings</Button>}
        </div>
      )}

      {done && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} data-testid="stops-verdict" className="mb-5 grid grid-cols-[auto_1fr] items-center gap-x-3">
          <span className={clsx('flex size-10 items-center justify-center rounded-full', found.length ? 'bg-warn text-paper' : 'bg-ok text-paper')}>
            {found.length ? <span className="cond text-[20px] font-semibold">{found.length}</span> : <CircleCheck className="size-5" />}
          </span>
          <span>
            <span className="block text-[15px] font-semibold text-ink">{found.length ? `New stop${found.length === 1 ? '' : 's'} found` : 'No new stops'}</span>
            <span className="block font-mono text-[11px] text-ink-3">
              {done.data.trips_used} of {done.data.trips_requested} trips · {done.data.candidate_count} stopping places checked
            </span>
          </span>
        </motion.div>
      )}

      {done?.data.stops_source === 'official' && (
        <p className="mb-4 border-l-2 border-rule-strong pl-3 text-[12px] text-ink-2">
          This route has no rows in the correction ledger, so its official stop positions were used.
        </p>
      )}

      {!info && detail?.status !== 'error' ? (
        <div className="space-y-2" role="status" aria-label="Loading route">
          <div className="hatch h-9 border border-rule" />
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="hatch h-7 border border-rule" />)}
        </div>
      ) : info && (
        <>
          <DetailTabs tab={tab} onChange={setTab} trailCount={trailCount} />
          {tab === 'line' ? (
            <>
              <SectionTitle aside={<span className="text-[11px] text-ink-3">{found.length ? 'tap a new stop' : 'start → end'}</span>}>Route line</SectionTitle>
              {!res && <p className="mb-3 text-[12px] text-ink-3">Scan the route to place the stops buses really make on this line.</p>}
              <LineDiagram stops={stops} found={found} focused={focused} onFocus={focus} />
            </>
          ) : (
            <FirebaseTrails detail={info as ScanRouteDetail} />
          )}
        </>
      )}
    </SidePanel>
  )
}

/** Two views of the route: its stop line (amber) and the Firebase GPS trails (orange). */
function DetailTabs({ tab, onChange, trailCount }: { tab: Tab; onChange: (t: Tab) => void; trailCount: number }) {
  const item = (value: Tab, label: string, icon: ReactNode, tone: 'warn' | 'fire', extra?: ReactNode) => {
    const on = tab === value
    return (
      <button
        role="tab"
        aria-selected={on}
        onClick={() => onChange(value)}
        data-testid={`ns-tab-${value}`}
        className={clsx(
          'relative flex h-9 flex-1 items-center justify-center gap-1.5 font-cond text-[13px] font-semibold transition-colors',
          on ? (tone === 'fire' ? 'text-fire' : 'text-warn') : 'text-ink-3 hover:text-ink',
        )}
      >
        {icon}{label}{extra}
        <span className={clsx('absolute inset-x-0 -bottom-px h-[3px] transition-opacity', tone === 'fire' ? 'bg-fire-bright' : 'bg-warn', on ? 'opacity-100' : 'opacity-0')} aria-hidden />
      </button>
    )
  }
  return (
    <div role="tablist" aria-label="Route views" className="mb-4 flex border-b border-rule-strong">
      {item('line', 'Route line', <ListOrdered className="size-3.5" aria-hidden />, 'warn')}
      {item('trails', 'GPS trails', <Flame className="size-3.5" aria-hidden />, 'fire',
        trailCount > 0 ? <span className="ml-0.5 rounded-full bg-fire px-1.5 font-mono text-[10px] leading-[16px] text-paper">{trailCount}</span> : null)}
    </div>
  )
}

/** Vertical station diagram: stops in order, new stops inserted where they fall. */
function LineDiagram({ stops, found, focused, onFocus }: {
  stops: NsStop[]; found: PotentialStop[]; focused: number | null; onFocus: (i: number | null) => void
}) {
  const places = useMemo(() => placeOnLine(stops, found), [stops, found])
  const byGap = useMemo(() => {
    const m = new Map<number, number[]>()
    places.forEach((p, i) => m.set(p.after, [...(m.get(p.after) ?? []), i]))
    for (const list of m.values()) list.sort((a, b) => places[a].t - places[b].t)
    return m
  }, [places])
  const last = stops.length - 1

  return (
    <ol className="relative" aria-label="Route line">
      {stops.map((s, i) => (
        <Fragment key={`${s.locationId}-${i}`}>
          <li className="relative flex min-h-[34px] items-center gap-3 pl-0">
            <Rail top={i > 0} bottom={i < last} />
            <span className={clsx(
              'relative z-[1] flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 font-mono text-[10px] font-semibold',
              i === 0 || i === last ? 'border-ink bg-ink text-paper' : 'border-ink bg-paper text-ink',
            )}>{i}</span>
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">{s.name}</span>
            {s.corrected && (
              <span className="shrink-0 rounded-[2px] border border-mark/60 px-1 font-cond text-[10px] font-semibold uppercase tracking-[0.06em] text-mark" title={`Corrected: moved ${metres(haversine(s.from, s))} from the database position`}>
                moved {metres(haversine(s.from, s))}
              </span>
            )}
          </li>
          {(byGap.get(i) ?? []).map((k) => {
            const p = found[k]
            const active = focused === k
            return (
              <li key={`n-${k}`} className="relative pl-0" data-testid={`potential-${k}`}>
                <Rail top bottom />
                <div className={clsx('relative ml-[34px] my-1 border transition-colors', active ? 'border-warn bg-[color-mix(in_oklab,var(--warn)_10%,transparent)]' : 'border-warn/40 hover:border-warn')}>
                  <span className="absolute -left-[34px] top-1/2 z-[1] flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center" aria-hidden>
                    <span className={clsx('size-3.5 rotate-45 border-2 border-warn', active ? 'bg-warn' : 'bg-paper')} />
                  </span>
                  <span className="absolute -left-[12px] top-1/2 w-[12px] border-t border-dashed border-warn" aria-hidden />
                  <button onClick={() => onFocus(active ? null : k)} aria-pressed={active} className="flex w-full items-start gap-2.5 px-2.5 py-2 text-left">
                    <span className="mt-px shrink-0 rounded-[2px] bg-warn px-1.5 py-px font-mono text-[10.5px] font-semibold text-paper">N{k + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink">{p.place_name ?? 'Unnamed place'}</span>
                      <span className="block text-[11px] text-ink-3 tabular">
                        {metres(p.nearest_official_stop.distance_m)} from {p.nearest_official_stop.name ?? `stop ${p.nearest_official_stop.location_id}`} · {metres(p.offset_from_route_m)} off route
                      </span>
                    </span>
                  </button>
                  {active && (
                    <div className="space-y-1.5 border-t border-warn/30 px-2.5 pb-2.5 pt-2 text-[11.5px] text-ink-2">
                      <p className="font-mono text-[10.5px] text-ink-3 tabular">{p.latitude.toFixed(5)}, {p.longitude.toFixed(5)} · {metres(p.chainage_m)} along the route</p>
                      {p.nearby_places.length > 1 && <p><span className="text-ink-3">Nearby: </span>{p.nearby_places.slice(1).join(' · ')}</p>}
                      {p.merged_points > 1 && <p className="text-ink-3">Merged from {p.merged_points} nearby stopping places.</p>}
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`}
                        target="_blank" rel="noreferrer noopener"
                        className="inline-flex items-center gap-1 font-medium text-warn underline-offset-2 hover:underline"
                      >
                        Open in Google Maps<ExternalLink className="size-3" aria-hidden />
                      </a>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </Fragment>
      ))}
    </ol>
  )
}

/** The line segment behind a row, centred on the 22px station column. */
function Rail({ top, bottom }: { top: boolean; bottom: boolean }) {
  return (
    <span className="pointer-events-none absolute left-[10px] top-0 bottom-0 w-[2px]" aria-hidden>
      {top && <span className="absolute inset-x-0 top-0 h-1/2 bg-ink" />}
      {bottom && <span className="absolute inset-x-0 bottom-0 h-1/2 bg-ink" />}
    </span>
  )
}

/** Thresholds sent with the next scan; the server's defaults are the original project's. */
function ScanOptions() {
  const options = usePotential((s) => s.options)
  const setOptions = usePotential((s) => s.setOptions)
  const changed = (Object.keys(DEFAULT_POTENTIAL_OPTIONS) as (keyof PotentialStopsOptions)[]).some((k) => options[k] !== DEFAULT_POTENTIAL_OPTIONS[k])
  return (
    <div className="mb-5 space-y-3 border border-rule-strong p-4" data-testid="scan-options">
      <div className="grid grid-cols-3 gap-2">
        <NumberField label="Trips" value={options.tripCount} min={1} max={30} onChange={(v) => setOptions({ tripCount: v })} />
        <NumberField label="From stop, m" value={options.stopDistanceM} min={50} max={5000} onChange={(v) => setOptions({ stopDistanceM: v })} />
        <NumberField label="Off route, m" value={options.routeOffsetM} min={10} max={5000} onChange={(v) => setOptions({ routeOffsetM: v })} />
      </div>
      <Switch
        checked={options.withNames}
        onChange={(withNames) => setOptions({ withNames })}
        label="Name places with Google"
        description="One Places lookup per new stop, on the server's key. Names only label results."
      />
      <div className="flex items-center justify-between text-[11px] text-ink-3">
        <span>Applies to the next scan. "Trips" is one per day, newest first.</span>
        {changed && <button className="text-mark hover:underline" onClick={() => setOptions(DEFAULT_POTENTIAL_OPTIONS)}>Reset to defaults</button>}
      </div>
    </div>
  )
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value))
  const [prev, setPrev] = useState(value)
  if (value !== prev) { setPrev(value); setText(String(value)) }
  const n = Number(text)
  const error = text.trim() === '' || !Number.isInteger(n) || n < min || n > max ? `${min}–${max}` : undefined
  return (
    <Field
      label={label}
      inputMode="numeric"
      value={text}
      error={error}
      onChange={(e) => {
        setText(e.target.value)
        const v = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isInteger(v) && v >= min && v <= max) onChange(v)
      }}
      onBlur={() => setText(String(value))}
    />
  )
}

function exportCsv(routeName: string, data: PotentialStopsResponse) {
  const rows = data.potential_stops.map((p, i) => ({
    route_id: data.route_id,
    route_name: routeName,
    new_stop: `N${i + 1}`,
    latitude: p.latitude,
    longitude: p.longitude,
    place_name: p.place_name ?? '',
    nearby_places: p.nearby_places.join(' | '),
    nearest_location_id: p.nearest_official_stop.location_id,
    nearest_stop_name: p.nearest_official_stop.name ?? '',
    nearest_stop_index: p.nearest_official_stop.index,
    distance_to_stop_m: p.nearest_official_stop.distance_m,
    offset_from_route_m: p.offset_from_route_m,
    chainage_m: p.chainage_m,
    stops_source: data.stops_source,
    trip_ids: data.trip_ids.join(' '),
  }))
  downloadText(Papa.unparse(rows, { newline: '\r\n' }), `route_${data.route_id}_new_stops.csv`)
}
