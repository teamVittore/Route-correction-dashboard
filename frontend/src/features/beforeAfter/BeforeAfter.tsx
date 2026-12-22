import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import clsx from 'clsx'
import { AlertCircle, ArrowLeft, ArrowRight, Compass, FileSpreadsheet, LoaderCircle, MapPinned, Search, X } from 'lucide-react'
import { useBeforeAfter } from '../../store/beforeAfter'
import { useUi } from '../../store/ui'
import type { Compare, Plot } from '../../store/ledger'
import { isMobile, prefersReducedMotion } from '../../map/camera'
import { LEDGER_DOCK } from '../../map/LedgerScene'
import { formatDistance } from '../../lib/geo'
import { isTyping } from '../../lib/hooks'
import { stopKey, type LedgerRoute } from '../../lib/api/corrections'
import { BEFORE_AFTER_ACCEPT } from '../../lib/beforeAfterFile'
import { Badge, Button, IconButton, Kbd, Segmented, SmoothScroll, Stat } from '../../components/ui'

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
 * Before and after of a corrected file from the route correction tool (fix_stops.py). The file
 * is read in the browser and kept in memory only: nothing is uploaded or saved. Plotting a route
 * docks the window to the side and draws the old and new stops, as the ledger does.
 */
export function BeforeAfter() {
  const plotted = useBeforeAfter((s) => s.plotted)
  const plot = useBeforeAfter((s) => s.plot)
  const setScreen = useUi((s) => s.setScreen)
  const { w, h } = useViewport()
  const close = useCallback(() => { plot(null); setScreen('landing') }, [plot, setScreen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isTyping(e) || useUi.getState().paletteOpen) return
      if (useBeforeAfter.getState().plotted) plot(null)
      else close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [plot, close])

  const [moving, setMoving] = useState(false)
  const docked = !!plotted
  const mobile = isMobile()
  const rect = docked
    ? mobile
      ? { left: 0, top: Math.round(h * 0.5), width: w, height: h - Math.round(h * 0.5) }
      : { left: w - LEDGER_DOCK - 12, top: 12, width: LEDGER_DOCK, height: h - 24 }
    : (() => {
        const width = Math.min(980, w - (mobile ? 24 : 64))
        const height = Math.min(680, h - (mobile ? 24 : 96))
        return { left: Math.round((w - width) / 2), top: Math.round((h - height) / 2), width, height }
      })()
  const reduce = prefersReducedMotion()

  return (
    <>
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
        aria-label={plotted ? `${plotted.title} before and after` : 'Before and after'}
        className={clsx('frost fixed left-0 top-0 z-40 flex flex-col overflow-hidden rounded-[5px]', moving && 'frost-moving')}
        initial={{ x: rect.left, y: rect.top + 24, width: rect.width, height: rect.height, opacity: 0, scale: 0.97 }}
        animate={{ x: rect.left, y: rect.top, width: rect.width, height: rect.height, opacity: 1, scale: 1 }}
        exit={{ opacity: 0, y: rect.top + 16, scale: 0.98, transition: { duration: 0.25 } }}
        transition={reduce ? { duration: 0 } : MOVE}
        onAnimationStart={() => setMoving(true)}
        onAnimationComplete={() => setMoving(false)}
        style={{ willChange: 'transform, width, height' }}
        data-testid="ba-window"
        data-docked={docked}
      >
        <div className={clsx('min-h-0 flex-1 flex-col', docked ? 'hidden' : 'ledger-fade-in flex')}>
          <FileView onClose={close} />
        </div>
        {plotted && <PlotView key={`plot-${plotted.title}-${plotted.subtitle}`} plot={plotted} />}
      </motion.section>
    </>
  )
}

/* ---------------- The opened file: pick one, or list its routes ---------------- */
type Show = 'changed' | 'all'

const FileView = memo(function FileView({ onClose }: { onClose: () => void }) {
  const status = useBeforeAfter((s) => s.status)
  const error = useBeforeAfter((s) => s.error)
  const hint = useBeforeAfter((s) => s.hint)
  const file = useBeforeAfter((s) => s.file)
  const open = useBeforeAfter((s) => s.open)
  const closeFile = useBeforeAfter((s) => s.close)
  const plotChanged = useBeforeAfter((s) => s.plotChanged)
  const inputRef = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const pick = () => inputRef.current?.click()
  const onFiles = (files: FileList | null | undefined) => { const f = files?.[0]; if (f) void open(f) }

  const routes = file?.routes ?? []
  const changed = routes.filter((r) => r.moved.length)
  const movedStops = changed.reduce((n, r) => n + r.moved.length, 0)
  const stops = routes.reduce((n, r) => n + r.stops.length, 0)

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false) }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files) }}
    >
      <div className="flex items-start gap-3 px-6 pb-4 pt-5 sm:px-7">
        <div className="min-w-0 flex-1">
          <p className="label flex items-center gap-2"><Compass className="size-3.5 text-mark" aria-hidden /> Before and after <Badge>Not saved</Badge></p>
          <h2 className="cond mt-1.5 truncate text-[28px] font-semibold leading-none text-ink" title={file?.fileName}>{file ? file.fileName : 'Check a corrected file'}</h2>
          {file && (
            <p className="mt-2 font-mono text-[11.5px] text-ink-3 tabular">
              {routes.length} route{routes.length === 1 ? '' : 's'} · {stops} stops · {movedStops} moved in {changed.length} route{changed.length === 1 ? '' : 's'}
              {file.checkedRoutes && ` · ${file.checkedRoutes.size} checked`}
            </p>
          )}
        </div>
        <input ref={inputRef} type="file" accept={BEFORE_AFTER_ACCEPT} className="hidden" onChange={(e) => { onFiles(e.target.files); e.target.value = '' }} data-testid="ba-input" />
        {file && (
          <>
            <Button size="sm" icon={<FileSpreadsheet className="size-3.5" />} onClick={pick} data-testid="ba-open-other">Open another</Button>
            <IconButton label="Close this file" onClick={closeFile}><X className="size-4" /></IconButton>
          </>
        )}
        {!file && <IconButton label="Back to start (Esc)" onClick={onClose}><X className="size-4" /></IconButton>}
      </div>

      {status === 'reading' ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-ink-2" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Reading the file…
        </div>
      ) : file ? (
        <RouteList key={file.fileName} routes={routes} warnings={file.warnings} onPlotChanged={changed.length > 1 ? plotChanged : undefined} />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-8">
          <button
            onClick={pick}
            className={clsx(
              'flex w-full max-w-[520px] flex-col items-center rounded-[6px] border-2 border-dashed px-6 py-10 text-center transition-colors',
              drag ? 'border-mark bg-mark-soft' : 'border-rule-strong hover:border-mark',
            )}
            data-testid="ba-pick"
          >
            <span className="flex size-12 items-center justify-center rounded-full border border-rule-strong text-mark"><Compass className="size-6" /></span>
            <span className="cond mt-4 text-[19px] font-semibold text-ink">Open the tool's corrected file</span>
            <span className="mt-1.5 max-w-[400px] text-[13.5px] leading-relaxed text-ink-2">
              Drop the <span className="font-mono text-[12.5px]">…_corrected.xlsx</span> or <span className="font-mono text-[12.5px]">.csv</span> from the route correction tool here, or click to choose it.
              It is only read in this tab: nothing is uploaded or saved.
            </span>
            {status === 'error' && (
              <span className="mt-4 flex max-w-[420px] items-start gap-2 border-l-2 border-bad py-1 pl-3 text-left text-[13px] text-ink" role="alert">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
                <span>{error}{hint && <span className="mt-0.5 block text-ink-2">{hint}</span>}</span>
              </span>
            )}
          </button>
        </div>
      )}
      {drag && file && (
        <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-[6px] border-2 border-dashed border-mark bg-mark-soft">
          <span className="cond text-[17px] font-semibold text-ink">Drop to open this file instead</span>
        </div>
      )}
    </div>
  )
})

const RouteList = memo(function RouteList({ routes, warnings, onPlotChanged }: { routes: LedgerRoute[]; warnings: string[]; onPlotChanged?: () => void }) {
  const plotRoute = useBeforeAfter((s) => s.plotRoute)
  const anyChanged = routes.some((r) => r.moved.length)
  const [show, setShow] = useState<Show>(anyChanged ? 'changed' : 'all')
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase()
    return routes
      .filter((r) => show === 'all' || r.moved.length)
      .filter((r) => !term || String(r.routeId).includes(term) || r.routeName.toLowerCase().includes(term))
      // Changed routes first, biggest move first; then the rest by route id.
      .sort((a, b) => b.maxShift - a.maxShift || a.routeId - b.routeId)
  }, [routes, show, q])
  const cols = 'grid grid-cols-[70px_minmax(0,2fr)_64px_70px_88px_92px] items-center gap-3'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {warnings.length > 0 && (
        <ul className="mx-6 mb-3 flex flex-col gap-1 border-l-2 border-warn py-1 pl-3 text-[12.5px] text-ink-2 sm:mx-7" data-testid="ba-warnings">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-rule px-6 py-3 sm:px-7">
        <Segmented<Show>
          size="sm"
          label="Which routes"
          value={show}
          onChange={setShow}
          options={[
            { value: 'changed', label: <>Changed <span className="font-mono text-[10.5px] opacity-70 tabular">{routes.filter((r) => r.moved.length).length}</span></> },
            { value: 'all', label: <>All <span className="font-mono text-[10.5px] opacity-70 tabular">{routes.length}</span></> },
          ]}
        />
        <label className="flex h-8 min-w-[200px] flex-1 items-center gap-2 rounded-[2px] border border-rule-strong bg-paper px-2.5 focus-within:border-ink sm:max-w-[280px]">
          <Search className="size-3.5 text-ink-3" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Route id or name" aria-label="Search routes" className="h-full w-full min-w-0 bg-transparent font-mono text-[12.5px] text-ink outline-none placeholder:text-ink-3" data-testid="ba-search" />
        </label>
        {onPlotChanged && (
          <Button variant="primary" size="sm" className="ml-auto" icon={<MapPinned className="size-3.5" />} onClick={onPlotChanged} data-testid="ba-plot-changed">
            Plot all changed
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="px-7 py-8 text-center text-[13px] text-ink-2">
          {show === 'changed' && !q ? 'No stop was moved in this file.' : 'No route matches.'}
        </p>
      ) : (
        <>
          <div className={clsx(cols, 'hidden px-7 py-2 md:grid')} aria-hidden>
            {['Route', 'Name', 'Stops', 'Moved', 'Max shift', ''].map((c, i) => (
              <span key={i} className={clsx('label', i >= 2 && i <= 4 && 'text-right')}>{c}</span>
            ))}
          </div>
          <SmoothScroll className="min-h-0 flex-1 border-t border-rule" label="Routes in the file">
            <ul className="pb-2">
              {rows.slice(0, 1000).map((r, i) => (
                <li
                  key={r.key}
                  className="ledger-row border-b border-rule transition-colors hover:bg-[color-mix(in_oklab,var(--mark)_7%,transparent)]"
                  style={i < 14 ? { animationDelay: `${80 + i * 30}ms` } : { animation: 'none' }}
                >
                  <div className={clsx(cols, 'hidden px-7 py-2.5 md:grid')}>
                    <span className="font-mono text-[12.5px] text-ink tabular">{r.routeId}</span>
                    <span className="truncate cond text-[15px] font-semibold text-ink" title={r.routeName}>{r.routeName}</span>
                    <span className="text-right font-mono text-[12.5px] tabular text-ink">{r.stops.length}</span>
                    <span className={clsx('text-right font-mono text-[12.5px] tabular', r.moved.length ? 'text-mark' : 'text-ink-3')}>{r.moved.length}</span>
                    <span className="text-right font-mono text-[12.5px] tabular text-ink-2">{r.moved.length ? formatDistance(r.maxShift) : '—'}</span>
                    <Button size="sm" variant="secondary" className="justify-self-end" icon={<MapPinned className="size-3.5" />} onClick={() => plotRoute(r.routeId)} data-testid={`ba-plot-${r.routeId}`}>
                      Plot
                    </Button>
                  </div>
                  <button className="flex w-full items-center gap-3 px-5 py-3 text-left md:hidden" onClick={() => plotRoute(r.routeId)}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate cond text-[15px] font-semibold text-ink">{r.routeName}</span>
                      <span className="block font-mono text-[11px] text-ink-3">#{r.routeId} · {r.moved.length}/{r.stops.length} moved{r.moved.length ? ` · max ${formatDistance(r.maxShift)}` : ''}</span>
                    </span>
                    <ArrowRight className="size-4 text-mark" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {rows.length > 1000 && <p className="px-7 py-3 text-[12px] text-ink-3">Showing the first 1000 of {rows.length} routes. Search to narrow it.</p>}
          </SmoothScroll>
        </>
      )}
    </div>
  )
})

/* ---------------- Docked: routes plotted before and after ---------------- */
const fade = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.3, delay: 0.18 } },
}

function PlotView({ plot: p }: { plot: Plot }) {
  const plot = useBeforeAfter((s) => s.plot)
  const plotRoute = useBeforeAfter((s) => s.plotRoute)
  const notes = useBeforeAfter((s) => s.file?.notes)
  const focusStop = useBeforeAfter((s) => s.focusStop)
  const focus = useBeforeAfter((s) => s.focus)
  const compare = useBeforeAfter((s) => s.compare)
  const setCompare = useBeforeAfter((s) => s.setCompare)

  const moved = useMemo(() => p.routes.flatMap((r) => r.moved).sort((a, b) => b.distance - a.distance), [p.routes])
  const stops = p.routes.reduce((n, r) => n + r.stops.length, 0)
  const maxShift = moved.reduce((m, s) => Math.max(m, s.distance), 0)
  const total = moved.reduce((m, s) => m + s.distance, 0)
  const multi = p.routes.length > 1
  const canCompare = moved.length > 0

  // B flips the map between the original and the corrected stops.
  useEffect(() => {
    if (!canCompare) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'b' || e.repeat || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || useUi.getState().paletteOpen) return
      const c = useBeforeAfter.getState().compare
      useBeforeAfter.getState().setCompare(c === 'before' ? 'after' : 'before')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canCompare])

  const routeName = (id: number) => p.routes.find((r) => r.routeId === id)?.routeName ?? `Route ${id}`

  return (
    <motion.div {...fade} className="flex min-h-0 flex-1 flex-col">
      <div className="px-5 pb-4 pt-4">
        <button onClick={() => plot(null)} className="flex items-center gap-1.5 cond text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-2 hover:text-ink" data-testid="ba-back">
          <ArrowLeft className="size-4" aria-hidden /> All routes in the file
        </button>
        <p className="label mt-4 flex items-center gap-2">{p.subtitle} <Badge>Not saved</Badge></p>
        <h2 className="cond mt-1 text-[24px] font-semibold leading-[1.08] text-ink">{p.title}</h2>
        <div className="mt-4 grid grid-cols-3 gap-3">
          <Stat label="Moved" value={<>{moved.length}<span className="text-[16px] text-ink-3">/{stops}</span></>} tone="brand" sub={multi ? `${p.routes.length} routes` : undefined} />
          <Stat label="Max shift" value={formatDistance(maxShift)} />
          <Stat label="Total" value={formatDistance(total)} />
        </div>
      </div>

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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-rule px-5 py-2.5 font-mono text-[11px] text-ink-2" aria-label="Map legend" data-testid="ba-legend">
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
            <p className="text-[13px] leading-relaxed text-ink-2">No stop was moved on this route; the map shows its stops as they are.</p>
          ) : (
            <>
              <p className="label mb-2">Moved stops · largest shift first</p>
              <ul className="flex flex-col gap-1.5" data-testid="ba-moved">
                {moved.slice(0, 500).map((s) => {
                  const k = stopKey(s)
                  const active = k === focusStop
                  const note = notes?.get(k)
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
                        {note?.matchedPlace && (
                          <span className="mt-1 block truncate text-[12.5px] text-ink-2" title={note.matchedPlace}>→ {note.matchedPlace}</span>
                        )}
                        <span className="mt-1 block font-mono text-[10.5px] leading-relaxed text-ink-3 tabular">
                          {multi && <>Route {s.routeId} · {routeName(s.routeId)}<br /></>}
                          ID {s.locationId} · {s.from.lat.toFixed(5)}, {s.from.lon.toFixed(5)} → <span className="text-ink-2">{s.to!.lat.toFixed(5)}, {s.to!.lon.toFixed(5)}</span>
                          {note?.updatedAt && <><br />Updated {note.updatedAt}</>}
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
                    <button onClick={() => plotRoute(r.routeId)} className="flex w-full items-baseline gap-2 border-b border-rule py-2 text-left hover:text-mark">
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

      {focusStop && (
        <div className="flex items-center border-t border-rule px-5 py-3">
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => focus(null)}>Whole {multi ? 'plot' : 'route'}</Button>
        </div>
      )}
    </motion.div>
  )
}
