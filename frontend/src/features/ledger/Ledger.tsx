import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useShallow } from 'zustand/react/shallow'
import clsx from 'clsx'
import { AlertCircle, ArrowLeft, ArrowRight, Database, Eye, LoaderCircle, MapPinned, RotateCw, Upload, X } from 'lucide-react'
import { districtLabel, routeProgress, useLedger, type Compare, type Plot, type Progress } from '../../store/ledger'
import { useUi } from '../../store/ui'
import { isMobile, prefersReducedMotion } from '../../map/camera'
import { LEDGER_DOCK } from '../../map/LedgerScene'
import { formatDistance } from '../../lib/geo'
import { isTyping } from '../../lib/hooks'
import { stopKey, type CorrectedRouteSummary } from '../../lib/api/corrections'
import { Badge, Button, IconButton, Kbd, Segmented, SmoothScroll, Stat } from '../../components/ui'
import { Select } from '../../components/Select'
import { readCorrectedFile, UPLOAD_ACCEPT, UploadPanel, type Picked } from './UploadCorrected'

/** A tween, not a spring: no long settling tail of tiny width/height changes (each one is a reflow). */
const MOVE = { duration: 0.55, ease: [0.22, 1, 0.36, 1] } as const

function useViewport() {
  const [v, setV] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return v
}

/**
 * Corrected routes (route_stop_corrections). A frosted window over the drifting map; Preview
 * slides it to the right edge, lifts the scrim and draws the chosen route or district before and after.
 */
export function Ledger() {
  const status = useLedger((s) => s.status)
  const load = useLedger((s) => s.load)
  const plotted = useLedger((s) => s.plotted)
  const plot = useLedger((s) => s.plot)
  const setScreen = useUi((s) => s.setScreen)
  const { w, h } = useViewport()

  useEffect(() => { if (status === 'idle') void load() }, [status, load])

  const close = useCallback(() => { plot(null); setScreen('landing') }, [plot, setScreen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isTyping(e) || useUi.getState().paletteOpen) return
      if (useLedger.getState().plotted) plot(null)
      else close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [plot, close])

  // While the window moves and resizes, the frosted blur is swapped for a near-opaque fill:
  // re-blurring the map behind a resizing window every frame is what made the move stutter.
  const [moving, setMoving] = useState(false)

  const docked = !!plotted
  const mobile = isMobile()
  const rect = docked
    ? mobile
      ? { left: 0, top: Math.round(h * 0.5), width: w, height: h - Math.round(h * 0.5) }
      : { left: w - LEDGER_DOCK - 12, top: 12, width: LEDGER_DOCK, height: h - 24 }
    : (() => {
        const width = Math.min(1080, w - (mobile ? 24 : 64))
        const height = Math.min(700, h - (mobile ? 24 : 96))
        return { left: Math.round((w - width) / 2), top: Math.round((h - height) / 2), width, height }
      })()
  const reduce = prefersReducedMotion()

  return (
    <>
      {/* Scrim: holds the map back while browsing, lifts away when routes are plotted. */}
      <motion.div
        aria-hidden
        className={clsx('fixed inset-0 z-30', docked && 'pointer-events-none')}
        initial={{ opacity: 0 }}
        animate={{ opacity: docked ? 0 : 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: docked ? 0.6 : 0.45 }}
        style={{ background: 'color-mix(in oklab, var(--paper) 38%, transparent)' }}
        onClick={docked ? undefined : close}
      />
      <motion.section
        role="dialog"
        aria-modal={!docked}
        aria-label={plotted ? `${plotted.title} plot` : 'Correction ledger'}
        // Position is a transform (x / y, composited); only width / height cause layout.
        className={clsx('frost fixed left-0 top-0 z-40 flex flex-col overflow-hidden rounded-[5px]', moving && 'frost-moving')}
        initial={{ x: rect.left, y: rect.top + 24, width: rect.width, height: rect.height, opacity: 0, scale: 0.97 }}
        animate={{ x: rect.left, y: rect.top, width: rect.width, height: rect.height, opacity: 1, scale: 1 }}
        exit={{ opacity: 0, y: rect.top + 16, scale: 0.98, transition: { duration: 0.25 } }}
        transition={reduce ? { duration: 0 } : MOVE}
        onAnimationStart={() => setMoving(true)}
        onAnimationComplete={() => setMoving(false)}
        style={{ willChange: 'transform, width, height' }}
        data-testid="ledger-window"
        data-docked={docked}
      >
        {/* The list stays mounted while a plot is shown (display: none), so going back does not
            rebuild the table, its scroll position or the upload state. */}
        <div className={clsx('min-h-0 flex-1 flex-col', docked ? 'hidden' : 'ledger-fade-in flex')}>
          <ListView onClose={close} />
        </div>
        {plotted && <PlotView key={`plot-${plotted.title}-${plotted.subtitle}`} plot={plotted} />}
      </motion.section>
    </>
  )
}

const fade = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.3, delay: 0.18 } },
}


/* ---------------- Filters + list of routes in the table ---------------- */
const ListView = memo(function ListView({ onClose }: { onClose: () => void }) {
  // Only what the list shows: focusing stops or loading a plot does not re-render it.
  const s = useLedger(useShallow((st) => ({
    status: st.status, error: st.error, summary: st.summary, sample: st.sample, district: st.district, route: st.route,
    progress: st.progress, setProgress: st.setProgress,
    load: st.load, loadSample: st.loadSample, setFilter: st.setFilter, preview: st.preview,
  })))
  const summary = s.summary

  const districts = useMemo(() => {
    const m = new Map<number, CorrectedRouteSummary>()
    for (const r of summary) if (r.district_id !== null && !m.has(r.district_id)) m.set(r.district_id, r)
    return [...m.values()].sort((a, b) => districtLabel(a).localeCompare(districtLabel(b)))
  }, [summary])
  const districtCounts = useMemo(() => {
    const m = new Map<number, number>()
    for (const r of summary) if (r.district_id !== null) m.set(r.district_id, (m.get(r.district_id) ?? 0) + 1)
    return m
  }, [summary])
  const inDistrict = useMemo(() => summary.filter((r) => s.district === 'all' || r.district_id === s.district), [summary, s.district])
  const selected = useMemo(() => inDistrict.filter((r) => s.route === 'all' || r.route_id === s.route), [inDistrict, s.route])
  const progressCounts = useMemo(() => {
    const c: Record<Progress, number> = { all: selected.length, none: 0, partial: 0, done: 0 }
    for (const r of selected) c[routeProgress(r)]++
    return c
  }, [selected])
  const rows = useMemo(() => s.progress === 'all' ? selected : selected.filter((r) => routeProgress(r) === s.progress), [selected, s.progress])
  const corrected = rows.reduce((n, r) => n + r.corrected_count, 0)
  const canPreview = s.route !== 'all' || s.district !== 'all'

  const fileRef = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [notice, setNotice] = useState('')
  const pickFile = () => fileRef.current?.click()
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) { setNotice(''); setPicked(await readCorrectedFile(file)) }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-3 px-6 pb-4 pt-5 sm:px-7">
        <div className="min-w-0 flex-1">
          <p className="label flex items-center gap-2">
            <span className="font-mono text-ink-3">02</span> Correction ledger
            {s.sample && <Badge tone="warn">Sample data</Badge>}
          </p>
          <h2 className="cond mt-1.5 text-[28px] font-semibold leading-none text-ink">{picked ? 'Upload corrected stops' : 'Corrected routes'}</h2>
          {s.status === 'ready' && !picked && (
            <p className="mt-2 font-mono text-[11.5px] text-ink-3 tabular">
              {rows.length} route{rows.length === 1 ? '' : 's'} · {corrected} corrected stop{corrected === 1 ? '' : 's'}
            </p>
          )}
          {notice && !picked && <p className="mt-1.5 text-[12.5px] text-ok" role="status">{notice}</p>}
        </div>
        <input ref={fileRef} type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={(e) => void onFile(e)} data-testid="ledger-upload-input" />
        {!picked && (
          <Button size="sm" icon={<Upload className="size-3.5" />} onClick={pickFile} title="Upload a CSV of corrected stops into route_stop_corrections" data-testid="ledger-upload">
            Upload CSV
          </Button>
        )}
        <IconButton label="Back to start (Esc)" onClick={onClose}><X className="size-4" /></IconButton>
      </div>

      {s.status === 'ready' && !picked && summary.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-rule px-6 py-3 sm:px-7">
          <div className="flex items-center gap-2">
            <span className="label">District</span>
            <Select
              label="District"
              value={s.district}
              onChange={(v) => s.setFilter({ district: v })}
              options={[
                { value: 'all' as const, label: 'All districts', hint: summary.length },
                ...districts.map((d) => ({ value: d.district_id!, label: `${districtLabel(d)} (${d.district_id})`, hint: districtCounts.get(d.district_id!) })),
              ]}
              className="w-[250px]"
              testId="ledger-district"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="label">Route</span>
            <Select
              label="Route"
              value={s.route}
              onChange={(v) => s.setFilter({ route: v })}
              options={[
                { value: 'all' as const, label: 'All routes', hint: inDistrict.length },
                ...inDistrict.map((r) => ({ value: r.route_id, label: `${r.route_id} · ${r.route_name?.trim() || `Route ${r.route_id}`}` })),
              ]}
              className="w-[300px]"
              testId="ledger-route"
            />
          </div>
          <Button
            variant="primary" size="sm" icon={<Eye className="size-3.5" />}
            disabled={!canPreview} onClick={() => void s.preview()}
            title={canPreview ? (s.route !== 'all' ? 'Plot this route before and after' : 'Plot every route of this district') : 'Choose a district or a route to preview'}
            data-testid="ledger-preview"
          >
            Preview
          </Button>
          {!canPreview && <span className="text-[12px] text-ink-3">Choose a district or a route to preview</span>}
          <div className="flex items-center gap-2" data-testid="ledger-progress">
            <span className="label">Status</span>
            <Segmented<Progress>
              size="sm"
              label="Filter routes by correction status"
              value={s.progress}
              onChange={s.setProgress}
              options={([
                ['all', 'All'],
                ['none', 'Not updated'],
                ['partial', 'Partly updated'],
                ['done', 'Updated'],
              ] as const).map(([value, label]) => ({
                value,
                label: <>{label} <span className="font-mono text-[10.5px] opacity-70 tabular">{progressCounts[value]}</span></>,
              }))}
            />
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1">
        {picked ? (
          <UploadPanel
            picked={picked}
            onDone={(m) => { setPicked(null); setNotice(m); void s.load() }}
            onCancel={() => setPicked(null)}
            onPickAgain={pickFile}
          />
        ) : s.status === 'loading' || s.status === 'idle' ? (
          <div className="flex h-full items-center justify-center gap-2 text-[13px] text-ink-2" role="status">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> Reading route_stop_corrections…
          </div>
        ) : s.status === 'unavailable' ? (
          <Notice
            icon={<Database className="size-5" />}
            title="Corrections endpoints not found"
            text={<>The ledger reads <code className="font-mono text-[12px]">/api/route-correction/corrected-routes</code> on the internal server,
              backed by the <code className="font-mono text-[12px]">route_stop_corrections</code> table. Restart the server so it picks up the new endpoints.</>}
            actions={<>
              <Button size="sm" icon={<RotateCw className="size-3.5" />} onClick={() => void s.load()}>Retry</Button>
              <Button variant="ghost" size="sm" onClick={s.loadSample}>Preview with sample data</Button>
            </>}
          />
        ) : s.status === 'error' ? (
          <Notice
            tone="bad"
            icon={<AlertCircle className="size-5" />}
            title="Could not load the ledger"
            text={s.error}
            actions={<>
              <Button size="sm" icon={<RotateCw className="size-3.5" />} onClick={() => void s.load()}>Retry</Button>
              <Button variant="ghost" size="sm" onClick={s.loadSample}>Preview with sample data</Button>
            </>}
          />
        ) : summary.length === 0 ? (
          <Notice icon={<Database className="size-5" />} title="route_stop_corrections is empty"
            text="Fill it with the INSERT in docs/sql/route_stop_corrections.sql, or upload a CSV of corrected stops."
            actions={<Button size="sm" icon={<Upload className="size-3.5" />} onClick={pickFile}>Upload corrected CSV</Button>} />
        ) : rows.length === 0 && s.progress !== 'all' ? (
          <Notice icon={<Database className="size-5" />} title="No routes match this status"
            text="Every route in this selection has a different correction status."
            actions={<Button size="sm" variant="ghost" onClick={() => s.setProgress('all')}>Show all routes</Button>} />
        ) : (
          <SummaryTable rows={rows} />
        )}
      </div>
    </div>
  )
})

const SummaryTable = memo(function SummaryTable({ rows }: { rows: CorrectedRouteSummary[] }) {
  const plotRoute = useLedger((s) => s.plotRoute)
  const cols = 'grid grid-cols-[minmax(0,1.1fr)_70px_minmax(0,2fr)_64px_84px_92px] items-center gap-3'
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={clsx(cols, 'hidden px-7 py-2 md:grid')} aria-hidden>
        {['District', 'Route', 'Name', 'Stops', 'Corrected', ''].map((c, i) => (
          <span key={i} className={clsx('label', (i === 3 || i === 4) && 'text-right')}>{c}</span>
        ))}
      </div>
      <SmoothScroll className="min-h-0 flex-1 border-t border-rule" label="Routes in route_stop_corrections">
        <ul className="pb-2">
          {rows.slice(0, 1000).map((r, i) => (
            // Plain elements with a CSS entrance (only the first rows are staggered), instead of one
            // motion component per row; rows off-screen skip layout and paint (content-visibility).
            <li
              key={r.route_id}
              className="ledger-row group border-b border-rule transition-colors hover:bg-[color-mix(in_oklab,var(--mark)_7%,transparent)]"
              style={i < 14 ? { animationDelay: `${120 + i * 30}ms` } : { animation: 'none' }}
            >
              <div className={clsx(cols, 'hidden px-7 py-2.5 md:grid')}>
                <span className="truncate text-[13px] text-ink-2" title={districtLabel(r)}>{districtLabel(r)}</span>
                <span className="font-mono text-[12.5px] text-ink tabular">{r.route_id}</span>
                <span className="truncate cond text-[15px] font-semibold text-ink" title={r.route_name ?? ''}>{r.route_name?.trim() || `Route ${r.route_id}`}</span>
                <span className="text-right font-mono text-[12.5px] tabular text-ink">{r.stop_count}</span>
                <span className={clsx('text-right font-mono text-[12.5px] tabular', r.corrected_count ? 'text-mark' : 'text-ink-3')}>{r.corrected_count}</span>
                <Button size="sm" variant="secondary" className="justify-self-end" icon={<MapPinned className="size-3.5" />} onClick={() => void plotRoute(r.route_id)} data-testid={`ledger-plot-${r.route_id}`}>
                  Plot
                </Button>
              </div>
              <button className="flex w-full items-center gap-3 px-5 py-3 text-left md:hidden" onClick={() => void plotRoute(r.route_id)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate cond text-[15px] font-semibold text-ink">{r.route_name?.trim() || `Route ${r.route_id}`}</span>
                  <span className="block font-mono text-[11px] text-ink-3">{districtLabel(r)} · #{r.route_id} · {r.corrected_count}/{r.stop_count} corrected</span>
                </span>
                <ArrowRight className="size-4 text-mark" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {rows.length > 1000 && <p className="px-7 py-3 text-[12px] text-ink-3">Showing the first 1000 of {rows.length} routes. Narrow it with the district or route filter.</p>}
      </SmoothScroll>
    </div>
  )
})

function Notice({ icon, title, text, actions, tone }: { icon: React.ReactNode; title: string; text: React.ReactNode; actions?: React.ReactNode; tone?: 'bad' }) {
  return (
    <div className="flex h-full items-center justify-center px-6 py-10">
      <div className="max-w-[460px] text-center">
        <span className={clsx('mx-auto flex size-11 items-center justify-center rounded-[3px] border', tone === 'bad' ? 'border-bad/60 text-bad' : 'border-rule-strong text-mark')}>{icon}</span>
        <p className="cond mt-4 text-[19px] font-semibold text-ink">{title}</p>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">{text}</p>
        {actions && <div className="mt-5 flex flex-wrap justify-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}

/* ---------------- Docked: a route or a district plotted ---------------- */
function PlotView({ plot: p }: { plot: Plot }) {
  const plot = useLedger((s) => s.plot)
  const plotRoute = useLedger((s) => s.plotRoute)
  const focusStop = useLedger((s) => s.focusStop)
  const focus = useLedger((s) => s.focus)
  const compare = useLedger((s) => s.compare)
  const setCompare = useLedger((s) => s.setCompare)

  const moved = useMemo(() => p.routes.flatMap((r) => r.moved).sort((a, b) => b.distance - a.distance), [p.routes])
  const stops = p.routes.reduce((n, r) => n + r.stops.length, 0)
  const maxShift = moved.reduce((m, s) => Math.max(m, s.distance), 0)
  const total = moved.reduce((m, s) => m + s.distance, 0)
  const multi = p.routes.length > 1
  const canCompare = p.status === 'ready' && moved.length > 0

  // B flips the map between the original and the corrected stops.
  useEffect(() => {
    if (!canCompare) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'b' || e.repeat || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || useUi.getState().paletteOpen) return
      const c = useLedger.getState().compare
      useLedger.getState().setCompare(c === 'before' ? 'after' : 'before')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canCompare])

  const routeName = (id: number) => p.routes.find((r) => r.routeId === id)?.routeName ?? `Route ${id}`

  return (
    <motion.div {...fade} className="flex min-h-0 flex-1 flex-col">
      <div className="px-5 pb-4 pt-4">
        <button onClick={() => plot(null)} className="flex items-center gap-1.5 cond text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-2 hover:text-ink" data-testid="ledger-back">
          <ArrowLeft className="size-4" aria-hidden /> All corrected routes
        </button>
        <p className="label mt-4">{p.subtitle}</p>
        <h2 className="cond mt-1 text-[24px] font-semibold leading-[1.08] text-ink">{p.title}</h2>
        {p.status === 'ready' && (
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Stat label="Moved" value={<>{moved.length}<span className="text-[16px] text-ink-3">/{stops}</span></>} tone="brand" sub={multi ? `${p.routes.length} routes` : undefined} />
            <Stat label="Max shift" value={formatDistance(maxShift)} />
            <Stat label="Total" value={formatDistance(total)} />
          </div>
        )}
      </div>

      {p.status === 'loading' ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-ink-2" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading stops…
        </div>
      ) : p.status === 'error' ? (
        <p className="mx-5 border-l-2 border-bad py-1 pl-3 text-[13px] text-ink" role="alert">{p.error}</p>
      ) : p.routes.length === 0 ? (
        <p className="mx-5 text-[13px] text-ink-2">No stops found for this selection.</p>
      ) : (
        <>
          {canCompare && (
            <div className="flex items-center gap-3 border-t border-rule px-5 py-2.5">
              <span className="label">Map</span>
              <Segmented<Compare>
                size="sm"
                label="Show on the map"
                value={compare}
                onChange={setCompare}
                options={[
                  { value: 'before', label: 'Before' },
                  { value: 'after', label: 'After' },
                  { value: 'both', label: 'Compare' },
                ]}
              />
              <span className="ml-auto hidden font-mono text-[11px] text-ink-3 sm:inline" title="Press B to flip between before and after"><Kbd>B</Kbd> flip</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-rule px-5 py-2.5 font-mono text-[11px] text-ink-2" aria-label="Map legend" data-testid="ledger-legend">
            {moved.length > 0 && compare !== 'after' && <span className="flex items-center gap-1.5"><span className="h-[2px] w-5 bg-[repeating-linear-gradient(90deg,var(--bad)_0_4px,transparent_4px_7px)]" />Before</span>}
            {(moved.length === 0 || compare !== 'before' || p.routes.some((r) => !r.moved.length)) && (
              <span className="flex items-center gap-1.5"><span className="h-[3px] w-5 bg-mark" />{moved.length === 0 ? 'Route' : compare === 'before' ? 'Unchanged route' : 'After'}</span>
            )}
            {moved.length > 0 && compare !== 'after' && <span className="flex items-center gap-1.5"><span className="size-3 rounded-full border-[1.5px] border-bad" />Old stop</span>}
            {moved.length > 0 && compare !== 'before' && <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-mark" />New stop</span>}
          </div>

          <SmoothScroll className="min-h-0 flex-1" label="Moved stops">
            <div className="px-5 py-3">
              {moved.length === 0 ? (
                <p className="text-[13px] leading-relaxed text-ink-2">No corrected coordinates in this selection yet; the map shows the current positions.</p>
              ) : (
                <>
                  <p className="label mb-2">Moved stops · largest shift first</p>
                  <ul className="flex flex-col gap-1.5">
                    {moved.slice(0, 500).map((s) => {
                      const k = stopKey(s)
                      const active = k === focusStop
                      return (
                        <li key={k}>
                          <button
                            onClick={() => focus(active ? null : k)}
                            aria-pressed={active}
                            className={clsx('w-full rounded-[3px] border px-3 py-2.5 text-left transition-colors', active ? 'border-mark bg-mark-soft' : 'border-rule hover:border-rule-strong')}
                          >
                            <span className="flex items-baseline gap-2">
                              <span className="font-mono text-[11px] text-ink-3 tabular">#{s.seq}</span>
                              <span className="min-w-0 flex-1 truncate cond text-[15px] font-semibold text-ink">{s.name}</span>
                              <span className="font-mono text-[12px] text-mark tabular">{formatDistance(s.distance)}</span>
                            </span>
                            <span className="mt-1 block font-mono text-[10.5px] leading-relaxed text-ink-3 tabular">
                              {multi && <>Route {s.routeId} · {routeName(s.routeId)}<br /></>}
                              ID {s.locationId} · {s.from.lat.toFixed(5)}, {s.from.lon.toFixed(5)} → <span className="text-ink-2">{s.to!.lat.toFixed(5)}, {s.to!.lon.toFixed(5)}</span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}

              {multi && (
                <>
                  <p className="label mb-2 mt-5">Routes in this plot</p>
                  <ul className="flex flex-col">
                    {p.routes.map((r) => (
                      <li key={r.key}>
                        <button onClick={() => void plotRoute(r.routeId)} className="flex w-full items-baseline gap-2 border-b border-rule py-2 text-left hover:text-mark">
                          <span className="font-mono text-[11px] text-ink-3 tabular">{r.routeId}</span>
                          <span className="min-w-0 flex-1 truncate cond text-[14px] font-semibold text-ink">{r.routeName}</span>
                          <span className={clsx('font-mono text-[11px] tabular', r.moved.length ? 'text-mark' : 'text-ink-3')}>{r.moved.length}/{r.stops.length}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </SmoothScroll>
        </>
      )}

      {focusStop && (
        <div className="flex items-center border-t border-rule px-5 py-3">
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => focus(null)}>Whole {multi ? 'plot' : 'route'}</Button>
        </div>
      )}
    </motion.div>
  )
}
