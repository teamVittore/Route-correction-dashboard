import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { Database, RefreshCw, Search } from 'lucide-react'
import { Button, Segmented } from '../../components/ui'
import { useData } from '../../store/data'
import { describeDbError, fetchDistricts, fetchRoutes, fetchRouteStopsCsv, type District, type RouteSummary } from '../../lib/api/routeStops'
import { fetchCorrectionSummary } from '../../lib/api/corrections'
import { announceLoaded } from './Welcome'

const LAST_DISTRICT = 'rc-last-district'

type Load<T> = { status: 'idle' | 'loading' | 'ready' | 'error'; data: T; error?: string }

/** Which routes the list shows, by whether they already have corrected stops. */
type View = 'all' | 'pending' | 'updated'

/** District → routes → load their stops from the internal server's database onto the map. */
export function DbPicker() {
  const [districts, setDistricts] = useState<Load<District[]>>({ status: 'loading', data: [] })
  const [districtId, setDistrictId] = useState<number | null>(() => Number(localStorage.getItem(LAST_DISTRICT)) || null)
  const [routes, setRoutes] = useState<Load<RouteSummary[]>>({ status: 'idle', data: [] })
  const [query, setQuery] = useState('')
  const [view, setView] = useState<View>('all')
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  /**
   * Routes that already have corrected stops in route_stop_corrections. Bulk loads leave them out so
   * the same route is not sent to Gemini again; they can still be ticked by hand. null = unknown.
   */
  const [updated, setUpdated] = useState<Set<number> | null>(null)

  useEffect(() => {
    const ctl = new AbortController()
    setDistricts({ status: 'loading', data: [] })
    fetchDistricts(ctl.signal)
      .then((data) => setDistricts({ status: 'ready', data }))
      .catch((e) => { const m = describeDbError(e); if (m) setDistricts({ status: 'error', data: [], error: m }) })
    return () => ctl.abort()
  }, [retry])

  useEffect(() => {
    if (!districtId || districts.status !== 'ready') return
    if (!districts.data.some((d) => d.id === districtId)) { setDistrictId(null); return }
    localStorage.setItem(LAST_DISTRICT, String(districtId))
    const ctl = new AbortController()
    setRoutes({ status: 'loading', data: [] })
    setPicked(new Set())
    setQuery('')
    setView('all')
    setUpdated(null)
    fetchRoutes(districtId, ctl.signal)
      .then((data) => setRoutes({ status: 'ready', data }))
      .catch((e) => { const m = describeDbError(e); if (m) setRoutes({ status: 'error', data: [], error: m }) })
    // Best effort: if the corrections table cannot be read, every route stays selectable.
    fetchCorrectionSummary(ctl.signal, districtId)
      .then((rows) => setUpdated(new Set(rows.filter((r) => Number(r.corrected_count) > 0).map((r) => r.route_id))))
      .catch(() => { if (!ctl.signal.aborted) setUpdated(new Set()) })
    return () => ctl.abort()
  }, [districtId, districts])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return routes.data.filter((r) =>
      (view === 'all' || (view === 'updated') === !!updated?.has(r.route_id)) &&
      (!q || String(r.route_id).includes(q) || (r.route_name ?? '').toLowerCase().includes(q)))
  }, [routes.data, query, view, updated])

  const district = districts.data.find((d) => d.id === districtId)
  const toggle = (id: number) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const isUpdated = (id: number) => !!updated?.has(id)
  const pending = useMemo(() => routes.data.filter((r) => !updated?.has(r.route_id)), [routes.data, updated])
  const updatedCount = routes.data.length - pending.length
  /** What Load sends: the ticked routes, or (nothing ticked) every route not updated yet. */
  const toLoad = picked.size ? routes.data.filter((r) => picked.has(r.route_id)) : pending
  const stopTotal = toLoad.reduce((a, r) => a + r.stop_count, 0)
  // Bulk tick: every route in the current filter that is not updated yet.
  const pickAll = () => setPicked((p) => new Set([...p, ...shown.filter((r) => !isUpdated(r.route_id)).map((r) => r.route_id)]))

  const load = async () => {
    if (!districtId || !district) return
    setLoading(true)
    setLoadError('')
    try {
      if (!toLoad.length) return
      // The whole district only when nothing in it is updated yet; otherwise name the routes.
      const whole = !picked.size && updatedCount === 0
      const ids = whole ? [] : toLoad.map((r) => r.route_id).sort((a, b) => a - b)
      const csv = await fetchRouteStopsCsv(districtId, ids)
      const slug = district.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')
      const name = whole ? `${slug}_all_routes.csv` : picked.size ? `${slug}_${ids.length}_routes.csv` : `${slug}_${ids.length}_pending_routes.csv`
      if (useData.getState().loadText(csv, name)) announceLoaded()
    } catch (e) {
      setLoadError(describeDbError(e))
    } finally {
      setLoading(false)
    }
  }

  if (districts.status === 'error') {
    return (
      <div className="border-l-2 border-bad py-1 pl-3" role="alert">
        <p className="text-sm text-ink">{districts.error}</p>
        <Button size="sm" variant="secondary" className="mt-2" icon={<RefreshCw className="size-3.5" />} onClick={() => setRetry((n) => n + 1)}>Retry</Button>
      </div>
    )
  }

  return (
    <div data-testid="db-picker">
      <label htmlFor="db-district" className="label mb-1.5 block">District</label>
      <select
        id="db-district"
        value={districtId ?? ''}
        onChange={(e) => setDistrictId(Number(e.target.value) || null)}
        disabled={districts.status !== 'ready'}
        className="h-9 w-full rounded-[2px] border border-rule-strong bg-paper px-2.5 font-mono text-[13px] text-ink outline-none focus:border-ink [&>option]:bg-paper"
      >
        <option value="">{districts.status === 'loading' ? 'Loading districts…' : 'Choose a district'}</option>
        {districts.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>

      {districtId && (
        <div className="mt-4">
          <div className="mb-1.5 flex min-h-5 items-center justify-between gap-3">
            <span className="label">Routes</span>
            {routes.status === 'ready' && (
              <span className="flex items-center gap-3 text-[12px] text-ink-3">
                {picked.size > 0 && <span className="tabular">{picked.size} of {routes.data.length} picked</span>}
                {shown.some((r) => !isUpdated(r.route_id) && !picked.has(r.route_id)) && (
                  <button className="font-medium text-ink-2 underline underline-offset-2 hover:text-ink" onClick={pickAll} title="Tick every listed route that is not already updated" data-testid="db-pick-all">Select all</button>
                )}
                {picked.size > 0 && <button className="font-medium text-ink-2 underline underline-offset-2 hover:text-ink" onClick={() => setPicked(new Set())}>Clear</button>}
              </span>
            )}
          </div>

          {routes.status === 'loading' && <p className="hatch border border-rule px-3 py-4 text-center text-xs text-ink-3">Loading routes…</p>}
          {routes.status === 'error' && <p className="border-l-2 border-bad py-1 pl-3 text-sm text-ink" role="alert">{routes.error}</p>}
          {routes.status === 'ready' && (
            routes.data.length === 0 ? (
              <p className="hatch border border-rule px-3 py-4 text-center text-xs text-ink-3">No active routes start in this district.</p>
            ) : (
              <>
                {updated !== null && updatedCount > 0 && (
                  <div className="mb-2" data-testid="db-status-filter">
                    <Segmented<View>
                      size="sm"
                      full
                      label="Show routes by status"
                      value={view}
                      onChange={setView}
                      options={([
                        ['all', 'All', routes.data.length],
                        ['pending', 'Not updated', pending.length],
                        ['updated', 'Updated', updatedCount],
                      ] as const).map(([value, text, n]) => ({
                        value,
                        label: <><span className="truncate">{text}</span><span className="font-mono text-[10.5px] font-normal opacity-70 tabular">{n}</span></>,
                      }))}
                    />
                  </div>
                )}
                <div className="flex items-center gap-2 border border-rule-strong bg-paper px-2.5 focus-within:border-ink">
                  <Search className="size-3.5 shrink-0 text-ink-3" aria-hidden />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter by name or ID"
                    aria-label="Filter routes"
                    className="h-8 w-full bg-transparent font-mono text-[12.5px] text-ink placeholder:text-ink-3 outline-none"
                  />
                </div>
                <ul className="scroll-area mt-1 max-h-[220px] border border-rule" data-lenis-prevent aria-label="Routes in district">
                  {shown.map((r) => {
                    const done = isUpdated(r.route_id)
                    return (
                      <li key={r.route_id}>
                        <label
                          className={clsx('flex cursor-pointer items-center gap-2.5 border-b border-rule px-2.5 py-1.5 text-[13px] last:border-b-0 hover:bg-mark-soft', picked.has(r.route_id) && 'bg-mark-soft')}
                          title={done ? 'Already has corrected stops in route_stop_corrections. Left out of bulk loads; tick it to run it again.' : undefined}
                        >
                          <input type="checkbox" checked={picked.has(r.route_id)} onChange={() => toggle(r.route_id)} className="accent-[var(--mark)]" />
                          <span className="w-10 shrink-0 font-mono text-[11px] text-ink-3 tabular">{r.route_id}</span>
                          <span className={clsx('min-w-0 flex-1 truncate', done ? 'text-ink-3' : 'text-ink')} title={r.route_name?.trim() || undefined}>{r.route_name?.trim() || 'Unnamed route'}</span>
                          {done && (
                            <span className="shrink-0 rounded-full border border-mark/40 px-1.5 py-px font-cond text-[10.5px] font-semibold uppercase tracking-[0.04em] text-mark" data-testid="route-updated">
                              Updated
                            </span>
                          )}
                          <span className="w-6 shrink-0 text-right font-mono text-[11px] text-ink-3 tabular" title={`${r.stop_count} stops`}>{r.stop_count}</span>
                        </label>
                      </li>
                    )
                  })}
                  {shown.length === 0 && (
                    <li className="px-2.5 py-3 text-center text-xs text-ink-3">
                      {query.trim() ? <>No routes match “{query}”.</> : view === 'pending' ? 'Every route in this district is already updated.' : 'No route in this district is updated yet.'}
                    </li>
                  )}
                </ul>
                <p className="mt-1.5 text-[11.5px] text-ink-3">
                  {updated === null
                    ? 'Checking which routes are already updated…'
                    : picked.size
                      ? `Load sends only the ${picked.size} ticked route${picked.size === 1 ? '' : 's'}.`
                    : updatedCount
                      ? `Leave everything unticked to load the ${pending.length} routes not yet updated. ${updatedCount} already updated route${updatedCount === 1 ? ' is' : 's are'} left out.`
                      : 'Leave everything unticked to load the whole district.'}
                </p>
              </>
            )
          )}
        </div>
      )}

      {loadError && <p className="mt-3 border-l-2 border-bad py-1 pl-3 text-sm text-ink" role="alert">{loadError}</p>}

      <Button
        variant="primary"
        size="lg"
        className="mt-4 w-full"
        icon={<Database className="size-4" />}
        loading={loading}
        disabled={routes.status !== 'ready' || updated === null || toLoad.length === 0}
        onClick={load}
        data-testid="db-load"
      >
        {routes.status !== 'ready' || !routes.data.length
          ? 'Load routes'
          : !toLoad.length
            ? 'Every route is already updated'
            : `Load ${toLoad.length} route${toLoad.length === 1 ? '' : 's'} · ${stopTotal} stops`}
      </Button>
    </div>
  )
}
