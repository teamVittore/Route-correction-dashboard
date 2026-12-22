import { useMemo } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import clsx from 'clsx'
import {
  AlertCircle, AlertTriangle, Check, Database, Play, RotateCcw, ScanSearch, Square, WandSparkles, X,
} from 'lucide-react'
import { useData, useLoadedOriginal } from '../../store/data'
import { useFix } from '../../store/fix'
import { isConnected, useSession } from '../../store/session'
import { SidePanel, StepRuler } from '../../components/SidePanel'
import { Badge, Button, Progress, SectionTitle, Stat, Switch } from '../../components/ui'
import { formatDuration, useNow } from '../../lib/hooks'
import { formatDistance } from '../../lib/geo'
import { useLiveCorrections } from '../../map/MapScene'
import { ReviewPanel } from './ReviewPanel'

export function FixPanel() {
  const phase = useFix((s) => s.phase)
  if (phase === 'review') return <ReviewPanel />
  if (phase === 'running') return <RunningPanel />
  if (phase === 'paused' || phase === 'error') return <PausedPanel />
  return <SetupPanel />
}

function FileCard() {
  const ds = useLoadedOriginal()
  const clear = useData((s) => s.clear)
  const reset = useFix((s) => s.reset)
  return (
    <div className="border border-rule-strong p-3.5">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center border border-rule-strong text-ink-2">
          <Database className="size-[18px]" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[13px] font-medium text-ink" title={ds.fileName}>{ds.fileName}</p>
          <p className="mt-0.5 text-xs text-ink-3 tabular">{ds.rows.length} rows · {ds.routes.length} routes · {ds.stops.size} unique stops</p>
        </div>
        <Badge tone="ok" icon={<Check className="size-3" />}>Valid</Badge>
      </div>
      {ds.warnings.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {ds.warnings.map((w) => (
            <li key={w} className="flex gap-2 border-l-2 border-warn py-1 pl-2.5 text-xs text-ink-2">
              <AlertTriangle className="mt-px size-3.5 shrink-0 text-warn" aria-hidden />
              {w}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} onClick={() => { reset(); clear() }}>Choose other routes</Button>
      </div>
    </div>
  )
}

function SetupPanel() {
  const ds = useLoadedOriginal()
  const startCount = useFix((s) => s.startCount)
  const setStartCount = useFix((s) => s.setStartCount)
  const autoContinue = useFix((s) => s.autoContinue)
  const setAutoContinue = useFix((s) => s.setAutoContinue)
  const batchSize = useFix((s) => s.batchSize)
  const setBatchSize = useFix((s) => s.setBatchSize)
  const start = useFix((s) => s.start)
  const session = useSession()
  const connected = isConnected(session)
  const longest = useMemo(() => Math.max(...ds.routes.map((r) => r.stops.length)), [ds])
  const safeStart = Math.min(startCount, ds.routes.length - 1)

  return (
    <SidePanel
      panelKey="fix-setup"
      label="Fix stops"
      eyebrow={<StepRuler step={2} />}
      title="Find & fix misplaced stops"
      icon={<WandSparkles className="size-5" />}
      footer={
        <div className="space-y-2">
          {!connected && (
            <p className="flex items-center gap-1.5 text-xs text-warn"><AlertCircle className="size-3.5" />Add your JWT and Gemini key in Connection settings first.</p>
          )}
          <Button
            variant="primary" size="lg" className="w-full" icon={<Play className="size-4" />}
            onClick={connected ? start : () => session.set({ connectOpen: true })}
            data-testid="start-fix"
          >
            {connected ? `Scan ${ds.routes.length - safeStart} route${ds.routes.length - safeStart === 1 ? '' : 's'}` : 'Connect to start'}
          </Button>
        </div>
      }
    >
      <FileCard />

      <div className="mt-5">
        <SectionTitle>What happens</SectionTitle>
        <ol className="space-y-2 text-[13px] text-ink-2">
          {[
            'For each route, distances and bearings between consecutive stops are calculated.',
            'Gemini flags stops that look misplaced (confidence 0.60 or higher).',
            'Google Places looks up each flagged stop near its neighbours and moves it.',
            'You review every move on the map before exporting.',
          ].map((t, i) => (
            <li key={t} className="flex gap-2.5">
              <span className="mt-px w-5 shrink-0 font-mono text-[11px] text-ink-3">{String(i + 1).padStart(2, '0')}</span>
              <span className="leading-snug">{t}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-5 space-y-4">
        <SectionTitle>Options</SectionTitle>
        <div>
          <label htmlFor="start-route" className="label mb-1.5 block">Start from route</label>
          <select
            id="start-route"
            value={safeStart}
            onChange={(e) => setStartCount(Number(e.target.value))}
            className="h-9 w-full rounded-[2px] border border-rule-strong bg-paper px-2.5 font-mono text-[13px] text-ink outline-none focus:border-ink [&>option]:bg-paper [&>option]:text-ink"
          >
            {ds.routes.map((r) => (
              <option key={r.id} value={r.index}>{r.index} · {r.id} — {r.name}</option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-ink-3">Leave at the first route to scan them all.</p>
        </div>
        <Switch
          checked={autoContinue}
          onChange={setAutoContinue}
          label="Continue automatically"
          description="If the server stops part-way (for example a Gemini rate limit), wait briefly and carry on until every route is done."
        />
        <div>
          <label htmlFor="batch-size" className="label mb-1.5 block">Routes per request</label>
          <select
            id="batch-size"
            value={batchSize}
            onChange={(e) => setBatchSize(Number(e.target.value))}
            className="h-9 w-full rounded-[2px] border border-rule-strong bg-paper px-2.5 font-mono text-[13px] text-ink outline-none focus:border-ink [&>option]:bg-paper"
          >
            {[1, 3, 5, 10, 20].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <p className="mt-1.5 text-xs text-ink-3">One route takes about 40 s on the server, and its gateway gives up after about a minute, so keep this at 1 unless the timeout is raised.</p>
        </div>
      </div>

      <div className="mt-5">
        <SectionTitle aside={<span className="text-[11px] text-ink-3 tabular">{ds.routes.length}</span>}>Routes loaded</SectionTitle>
        <ul className="space-y-1">
          {ds.routes.map((r) => (
            <li key={r.id} className={clsx('flex items-center gap-3 border-b border-rule py-1.5 text-[13px]', r.index < safeStart && 'opacity-40')}>
              <span className="w-6 text-right font-mono text-[11px] text-ink-3">{r.index}</span>
              <span className="min-w-0 flex-1 truncate text-ink">{r.name}</span>
              <span className="relative h-[3px] w-14 overflow-hidden bg-rule" aria-hidden>
                <span className="absolute inset-y-0 left-0 bg-ink-2" style={{ width: `${(r.stops.length / longest) * 100}%` }} />
              </span>
              <span className="w-12 text-right text-[11px] text-ink-3 tabular">{r.stops.length} stops</span>
            </li>
          ))}
        </ul>
      </div>
    </SidePanel>
  )
}

function RunningPanel() {
  const ds = useLoadedOriginal()
  const { cursor, routesDone, startedAt, logs, cancel, startCount } = useFix()
  const now = useNow(1000)
  const live = useLiveCorrections()
  const total = ds.routes.length
  const span = Math.max(1, total - startCount)
  const pct = ((routesDone - startCount) / span) * 100
  const current = ds.routes[cursor]
  const waitUntil = useFix((s) => s.waitUntil)
  const waitReason = useFix((s) => s.waitReason)

  return (
    <SidePanel
      panelKey="fix-running"
      label="Fix stops progress"
      eyebrow="Running"
      title="Scanning the network"
      icon={<ScanSearch className="size-5" />}
      footer={<Button variant="danger" className="w-full" icon={<Square className="size-3.5" />} onClick={cancel} data-testid="stop-run">Stop</Button>}
    >
      <div className="border border-rule-strong p-4" aria-live="polite">
        <div className="flex items-baseline justify-between">
          <p className="cond text-[15px] font-semibold text-ink">
            Routes <span className="tabular">{Math.min(routesDone, total)}</span> of <span className="tabular">{total}</span> done
          </p>
          <span className="font-mono text-xs text-ink-3 tabular">{formatDuration(now - (startedAt ?? now))}</span>
        </div>
        <div className="mt-3"><Progress value={pct} indeterminate label="Correction progress" /></div>
        {current && (
          <p className="mt-3 text-xs leading-relaxed text-ink-2">
            {waitUntil
              ? <>{waitReason ?? 'Rate limited'}. Retrying route <span className="font-mono text-ink">{cursor}</span> in <span className="font-mono text-ink tabular" data-testid="rate-wait">{Math.max(0, Math.ceil((waitUntil - now) / 1000))}s</span></>
              : <>Server is working on route <span className="font-mono text-ink">{cursor}</span> · {current.name}</>}
          </p>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Stat label="Fixes found" value={live.length} tone="brand" />
        <Stat label="Server calls" value={logs.length + 1} sub="one per batch" />
      </div>

      <div className="mt-5">
        <SectionTitle>Found so far</SectionTitle>
        {live.length === 0 ? (
          <p className="hatch border border-rule px-3 py-4 text-center text-xs text-ink-3">Corrections appear here, and on the map, as each partial run finishes.</p>
        ) : (
          <ul className="space-y-1.5">
            <AnimatePresence initial={false}>
              {live.map((c) => (
                <motion.li
                  key={c.locationId}
                  layout
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="flex items-center justify-between gap-3 border-b border-rule py-2 text-[13px]"
                >
                  <span className="cond truncate text-[14px] font-semibold text-ink">{c.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-mark tabular">moved {formatDistance(c.distance)}</span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>

      {logs.length > 0 && <RunLogList />}
    </SidePanel>
  )
}

function RunLogList() {
  const logs = useFix((s) => s.logs)
  return (
    <div className="mt-5">
      <SectionTitle>Run log</SectionTitle>
      <ol className="relative space-y-3 border-l border-rule pl-4">
        {logs.map((l, i) => (
          <li key={l.jobId} className="relative text-xs">
            <span className={clsx('absolute -left-[20.5px] top-1 size-2 ring-2 ring-paper', l.done ? 'bg-ok' : 'bg-mark')} />
            <p className="font-medium text-ink">
              Call {i + 1}: routes {l.fromCount}–{l.done ? 'end' : (l.continueFrom ?? l.fromCount) - 1}
              {l.done ? ' · complete' : ` · continue at ${l.continueFrom}`}
            </p>
            {l.serverError && <p className="mt-0.5 text-ink-3">Server note: {l.serverError}</p>}
          </li>
        ))}
      </ol>
    </div>
  )
}

function PausedPanel() {
  const ds = useLoadedOriginal()
  const { phase, error, pauseReason, routesDone, cursor, resume, reviewNow, reset, logs } = useFix()
  const session = useSession()
  const live = useLiveCorrections()
  const total = ds.routes.length
  const isError = phase === 'error'

  return (
    <SidePanel
      panelKey="fix-paused"
      label="Fix stops paused"
      eyebrow={isError ? 'Stopped by an error' : 'Paused'}
      title={isError ? error?.title ?? 'Something went wrong' : `Done up to route ${routesDone} of ${total}`}
      icon={isError ? <AlertCircle className="size-5" /> : <WandSparkles className="size-5" />}
      footer={
        <div className="space-y-2">
          <Button variant="primary" className="w-full" icon={<Play className="size-4" />} onClick={resume} data-testid="resume-run">
            {logs.length ? `Continue from route ${cursor}` : 'Try again'}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={reviewNow} disabled={!logs.length}>Review {live.length} fix{live.length === 1 ? '' : 'es'}</Button>
            <Button variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={reset}>Start over</Button>
          </div>
        </div>
      }
    >
      <div className={clsx('border-l-2 py-1 pl-3 text-sm', isError ? 'border-bad' : 'border-warn')} role={isError ? 'alert' : 'status'}>
        <p className="leading-relaxed text-ink">{isError ? error?.message : pauseReason}</p>
        {isError && error?.action === 'reconnect' && (
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => session.set({ connectOpen: true })}>Open connection settings</Button>
        )}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Stat label="Routes done" value={`${routesDone}/${total}`} />
        <Stat label="Fixes so far" value={live.length} tone="brand" />
      </div>
      <p className="mt-4 text-xs leading-relaxed text-ink-3">
        Continuing picks up at the next unscanned route; fixes found so far are kept.
      </p>
      {logs.length > 0 && <RunLogList />}
    </SidePanel>
  )
}
