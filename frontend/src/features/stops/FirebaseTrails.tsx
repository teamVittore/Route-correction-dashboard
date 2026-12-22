import { useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AlertCircle, CalendarDays, Crosshair, Eye, EyeOff, Flame, LoaderCircle, Radar, X } from 'lucide-react'
import { DAY_COLORS, groupByDay, usePotential } from '../../store/potential'
import { MAX_TRAIL_TRIPS, type RouteTrip, type ScanRouteDetail } from '../../lib/api/endpoints'
import { useTrailColors } from './StopsScene'
import { fmtDay, fmtTime } from './shared'

const MAX_SHOWN = MAX_TRAIL_TRIPS * 2
const COLLAPSED_DAYS = 8

/**
 * Firebase section (orange, like the Firebase console): pick one trip day or several and draw the
 * buses' recorded GPS trails on the map, then optionally scan with exactly those trips.
 */
export function FirebaseTrails({ detail }: { detail: ScanRouteDetail }) {
  const days = useMemo(() => groupByDay(detail.trips), [detail.trips])
  const trails = usePotential((s) => s.trails)
  const cache = usePotential((s) => s.trailCache)
  const showTrails = usePotential((s) => s.showTrails)
  const clearTrails = usePotential((s) => s.clearTrails)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [allDays, setAllDays] = useState(false)

  const mine = trails.routeId === detail.route_id
  const pickedTrips = useMemo(() => days.filter((d) => picked.has(d.date)).flatMap((d) => d.trips), [days, picked])
  const colors = useTrailColors()
  /** Day -> its colour on the map, for days currently drawn. */
  const drawnDays = useMemo(() => {
    const m = new Map<string, string>()
    if (!mine) return m
    for (const id of trails.shown) {
      const t = cache[id]
      if (t && !m.has(t.trip_date)) m.set(t.trip_date, colors.get(id) ?? DAY_COLORS[0])
    }
    return m
  }, [mine, trails.shown, cache, colors])

  const toggle = (date: string) => setPicked((p) => { const n = new Set(p); if (n.has(date)) n.delete(date); else n.add(date); return n })
  const pickLatest = (n: number) => setPicked(new Set(days.slice(0, n).map((d) => d.date)))
  const show = () => void showTrails(detail.route_id, pickedTrips.map((t) => t.trip_id))
  // The picked days are already drawn (or being drawn).
  const unchanged = mine && trails.status === 'ready' && sameSet(pickedTrips.slice(0, MAX_SHOWN).map((t) => t.trip_id), trails.shown)

  if (!days.length) {
    return (
      <Shell count="no trips">
        <p className="text-[12.5px] text-ink-2">No completed trips in the last 30 trip dates, so there is no GPS to draw.</p>
      </Shell>
    )
  }

  const visibleDays = allDays ? days : days.slice(0, COLLAPSED_DAYS)
  return (
    <Shell count={`${days.length} trip day${days.length === 1 ? '' : 's'}`}>
      <p className="text-[12.5px] leading-snug text-ink-2">
        Draw where the buses actually drove. Pick one day, or several to compare them.
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Quick pick">
        <QuickPick onClick={() => pickLatest(1)} active={picked.size === 1 && picked.has(days[0].date)}>Latest day</QuickPick>
        {days.length > 1 && <QuickPick onClick={() => pickLatest(3)} active={picked.size === Math.min(3, days.length) && days.slice(0, 3).every((d) => picked.has(d.date))}>Last 3 days</QuickPick>}
        {days.length > 3 && <QuickPick onClick={() => pickLatest(7)} active={picked.size === Math.min(7, days.length) && days.slice(0, 7).every((d) => picked.has(d.date))}>Last 7 days</QuickPick>}
        {picked.size > 0 && (
          <button onClick={() => setPicked(new Set())} className="ml-auto inline-flex h-7 items-center gap-1 px-1.5 text-[12px] font-medium text-ink-3 hover:text-ink">
            <X className="size-3" aria-hidden />Clear
          </button>
        )}
      </div>

      <ul className="mt-2.5 grid grid-cols-2 gap-1.5" aria-label="Trip days">
        {visibleDays.map((d) => {
          const on = picked.has(d.date)
          const drawn = drawnDays.get(d.date)
          return (
            <li key={d.date}>
              <button
                onClick={() => toggle(d.date)}
                aria-pressed={on}
                data-testid={`trip-day-${d.date}`}
                className={clsx(
                  'flex w-full items-center gap-2 rounded-[2px] border px-2.5 py-1.5 text-left transition-colors',
                  on ? 'border-fire bg-fire text-paper' : 'border-fire/35 bg-paper hover:border-fire',
                )}
              >
                <CalendarDays className={clsx('size-3.5 shrink-0', on ? 'text-paper' : 'text-fire')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold leading-tight">{fmtDay(d.date)}</span>
                  <span className={clsx('block text-[11px] leading-tight', on ? 'text-paper/85' : 'text-ink-3')}>{d.trips.length} trip{d.trips.length === 1 ? '' : 's'}</span>
                </span>
                {drawn && <span className="h-[3px] w-4 shrink-0 rounded-full ring-1 ring-paper/60" style={{ background: drawn }} title="On the map" />}
              </button>
            </li>
          )
        })}
      </ul>
      {days.length > COLLAPSED_DAYS && (
        <button onClick={() => setAllDays((v) => !v)} className="mt-1.5 text-[12px] font-medium text-fire hover:underline">
          {allDays ? 'Show fewer days' : `Show all ${days.length} days`}
        </button>
      )}

      <div className="mt-3 flex items-center gap-3">
        <span className="min-w-0 flex-1 text-[12px] text-ink-2 tabular" aria-live="polite">
          {picked.size ? <>{picked.size} day{picked.size === 1 ? '' : 's'} · <b className="font-semibold text-ink">{pickedTrips.length}</b> trip{pickedTrips.length === 1 ? '' : 's'}</> : 'No day picked'}
          {pickedTrips.length > MAX_SHOWN && <span className="block text-[11px] text-ink-3">The newest {MAX_SHOWN} are drawn.</span>}
        </span>
        <button
          onClick={show}
          disabled={!picked.size || (mine && trails.status === 'loading') || unchanged}
          data-testid="show-trails"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[2px] bg-fire px-3.5 font-cond text-[13px] font-semibold text-paper transition-[filter] hover:brightness-110 disabled:opacity-45"
        >
          {mine && trails.status === 'loading' ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <Flame className="size-3.5" aria-hidden />}
          {unchanged ? 'On the map' : 'Show on map'}
        </button>
      </div>

      {mine && trails.status === 'loading' && (
        <div className="mt-3" role="status">
          <p className="text-[12px] text-ink-2">Reading GPS pings from Firebase…</p>
          <div className="relative mt-1.5 h-1 overflow-hidden bg-fire-soft">
            <div className="absolute inset-y-0 w-1/3 animate-[fb-load_1.1s_ease-in-out_infinite] bg-fire-bright" />
          </div>
        </div>
      )}

      {mine && trails.status === 'error' && trails.error && (
        <div className="mt-3 border-l-2 border-bad py-0.5 pl-3" role="alert">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink"><AlertCircle className="size-3.5 text-bad" />{trails.error.title}</p>
          <p className="mt-0.5 text-[12px] text-ink-2">{trails.error.message}</p>
        </div>
      )}

      {mine && trails.status === 'ready' && trails.shown.length > 0 && <TrailLegend routeId={detail.route_id} onClear={() => { clearTrails(); setPicked(new Set()) }} />}
    </Shell>
  )
}

function Shell({ count, children }: { count: string; children: ReactNode }) {
  return (
    <section aria-labelledby="fb-title" className="border border-fire/50" data-testid="firebase-trails">
      <div className="flex h-8 items-center gap-2 bg-fire px-3 text-paper">
        <Flame className="size-3.5" aria-hidden />
        <h3 id="fb-title" className="flex-1 font-cond text-[11px] font-semibold uppercase tracking-[0.14em]">Firebase · GPS trails</h3>
        <span className="font-mono text-[10.5px] text-paper/85">{count}</span>
      </div>
      <div className="bg-fire-soft p-3.5">{children}</div>
    </section>
  )
}

function QuickPick({ onClick, active, children }: { onClick: () => void; active: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'inline-flex h-7 items-center rounded-full border px-2.5 text-[12px] font-medium transition-colors',
        active ? 'border-fire bg-fire text-paper' : 'border-fire/45 text-fire hover:bg-fire-soft hover:border-fire',
      )}
    >
      {children}
    </button>
  )
}

/** Trails on the map, by day: hide one, or highlight one to see its individual pings. */
function TrailLegend({ routeId, onClear }: { routeId: number; onClear: () => void }) {
  const trails = usePotential((s) => s.trails)
  const cache = usePotential((s) => s.trailCache)
  const toggleTrail = usePotential((s) => s.toggleTrail)
  const focusTrail = usePotential((s) => s.focusTrail)
  const scan = usePotential((s) => s.scan)
  const scanning = usePotential((s) => s.results[routeId]?.status === 'loading')
  const colors = useTrailColors()
  const days = useMemo(() => groupByDay(trails.shown.map((id) => cache[id]).filter(Boolean)), [trails.shown, cache])
  const withGps = trails.shown.filter((id) => !trails.hidden.includes(id) && cache[id]?.point_count)
  const pings = trails.shown.reduce((a, id) => a + (cache[id]?.point_count ?? 0), 0)

  return (
    <div className="mt-4 border-t border-fire/30 pt-3">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="label">On the map</span>
        <span className="font-mono text-[11px] text-ink-3 tabular">{trails.shown.length} trips · {pings.toLocaleString('en-IN')} pings</span>
      </div>
      <div className="space-y-2.5">
        {days.map((d) => (
          <div key={d.date}>
            <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold text-ink">
              <span className="h-[3px] w-5 rounded-full" style={{ background: colors.get(d.trips[0].trip_id) }} aria-hidden />
              {fmtDay(d.date)}
            </div>
            <ul className="space-y-px">
              {d.trips.map((t) => <TrailRow key={t.trip_id} t={t} color={colors.get(t.trip_id)!} hidden={trails.hidden.includes(t.trip_id)} focused={trails.focused === t.trip_id} pings={t.point_count} onToggle={() => toggleTrail(t.trip_id)} onFocus={() => focusTrail(trails.focused === t.trip_id ? null : t.trip_id)} />)}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[11px] text-ink-3">Tap a trip (or its line on the map) to highlight it and see each GPS ping.</p>
      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        <button
          onClick={() => void scan(routeId, { tripIds: withGps.slice(0, MAX_TRAIL_TRIPS) })}
          disabled={!withGps.length || scanning}
          data-testid="scan-with-trails"
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[2px] border border-warn font-cond text-[13px] font-semibold text-warn transition-colors hover:bg-[color-mix(in_oklab,var(--warn)_8%,transparent)] disabled:opacity-45"
        >
          {scanning ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <Radar className="size-3.5" aria-hidden />}
          Scan with {Math.min(withGps.length, MAX_TRAIL_TRIPS)} shown trip{withGps.length === 1 ? '' : 's'}
        </button>
        <button onClick={onClear} className="inline-flex h-9 items-center gap-1 rounded-[2px] px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-fire-soft hover:text-ink">
          <X className="size-3.5" aria-hidden />Clear
        </button>
      </div>
    </div>
  )
}

function TrailRow({ t, color, hidden, focused, pings, onToggle, onFocus }: {
  t: RouteTrip; color: string; hidden: boolean; focused: boolean; pings: number; onToggle: () => void; onFocus: () => void
}) {
  const none = pings === 0
  return (
    <li className={clsx('flex items-center gap-1 rounded-[2px] transition-colors', focused ? 'bg-paper ring-1 ring-fire' : 'hover:bg-paper/70')} data-testid={`trail-${t.trip_id}`}>
      <button
        onClick={onFocus}
        disabled={hidden || none}
        aria-pressed={focused}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left disabled:cursor-default"
      >
        <span className={clsx('size-2.5 shrink-0 rounded-full', hidden && 'opacity-30')} style={{ background: none ? 'transparent' : color, boxShadow: none ? `inset 0 0 0 1.5px ${color}` : undefined }} aria-hidden />
        <span className={clsx('font-mono text-[12px] tabular', hidden ? 'text-ink-3 line-through' : 'text-ink')}>{fmtTime(t.start_time)}–{fmtTime(t.end_time)}</span>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-3">{t.bus_number ?? `Trip ${t.trip_id}`}</span>
        {none
          ? <span className="rounded-[2px] border border-rule-strong px-1 font-cond text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-3">No GPS</span>
          : <span className="font-mono text-[11px] text-ink-3 tabular">{pings}</span>}
        {focused && <Crosshair className="size-3 shrink-0 text-fire" aria-hidden />}
      </button>
      <button
        onClick={onToggle}
        disabled={none}
        aria-label={hidden ? 'Show this trail' : 'Hide this trail'}
        title={hidden ? 'Show this trail' : 'Hide this trail'}
        className="flex size-7 shrink-0 items-center justify-center rounded-[2px] text-ink-3 hover:text-ink disabled:opacity-30"
      >
        {hidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
    </li>
  )
}

function sameSet(a: number[], b: number[]) {
  if (a.length !== b.length) return false
  const s = new Set(b)
  return a.every((x) => s.has(x))
}
