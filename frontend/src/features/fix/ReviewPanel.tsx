import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import clsx from 'clsx'
import { Check, CircleCheck, Download, FileDown, Keyboard, RotateCcw, Undo2, WandSparkles, X } from 'lucide-react'
import { useLoadedOriginal } from '../../store/data'
import { useFix, type Decision } from '../../store/fix'
import { useUi } from '../../store/ui'
import { SidePanel, StepRuler } from '../../components/SidePanel'
import { Badge, Button, IconButton, Segmented, Tally } from '../../components/ui'
import { buildCorrectedCsv, downloadText, type Correction } from '../../lib/csv'
import { formatCoord, formatDistance } from '../../lib/geo'
import { isTyping } from '../../lib/hooks'

type Filter = 'all' | Decision

export function ReviewPanel() {
  const original = useLoadedOriginal()
  const { corrections, decisions, selectedId, select, decide, decideAll, undo, history, reset } = useFix()
  const setShortcuts = useUi((s) => s.setShortcuts)
  const [filter, setFilter] = useState<Filter>('all')

  const counts = useMemo(() => {
    const c = { pending: 0, accepted: 0, rejected: 0 }
    for (const x of corrections) c[decisions[x.locationId] ?? 'pending']++
    return c
  }, [corrections, decisions])
  const visible = corrections.filter((c) => filter === 'all' || (decisions[c.locationId] ?? 'pending') === filter)
  const maxDist = Math.max(1, ...corrections.map((c) => c.distance))
  const reviewed = corrections.length - counts.pending

  useReviewShortcuts(visible)

  const exportCsv = () => {
    const accepted = corrections.filter((c) => decisions[c.locationId] === 'accepted')
    const base = original.fileName.replace(/\.csv$/i, '')
    downloadText(buildCorrectedCsv(original, accepted), `${base}_corrected.csv`)
    useUi.getState().toast({
      tone: 'success',
      title: 'Corrected CSV exported',
      message: `${accepted.length} correction${accepted.length === 1 ? '' : 's'} applied${counts.pending + counts.rejected ? `; ${counts.pending + counts.rejected} kept at original coordinates` : ''}.`,
    })
  }

  /** Every suggestion applied (what the server would have produced for the whole network). */
  const downloadAll = () => {
    const text = useFix.getState().workingText
    if (!text) return
    downloadText(text, `${original.fileName.replace(/\.csv$/i, '')}_all_suggestions.csv`)
  }

  return (
    <SidePanel
      panelKey="fix-review"
      label="Review corrections"
      eyebrow={<StepRuler step={3} />}
      title={corrections.length ? `${corrections.length} stops moved` : 'Nothing to correct'}
      icon={<WandSparkles className="size-5" />}
      actions={
        <>
          <IconButton label="Undo last decision (Z)" onClick={undo} disabled={!history.length} className="disabled:opacity-35"><Undo2 className="size-4" /></IconButton>
          <IconButton label="Keyboard shortcuts (?)" onClick={() => setShortcuts(true)}><Keyboard className="size-4" /></IconButton>
        </>
      }
      footer={
        corrections.length ? (
          <div className="space-y-2.5">
            <p className="text-xs text-ink-3" aria-live="polite">
              {counts.pending ? `${counts.pending} still pending · pending and rejected stops keep their original coordinates.` : 'All changes reviewed.'}
            </p>
            <Button variant="primary" size="lg" className="w-full" icon={<Download className="size-4" />} onClick={exportCsv} data-testid="export-csv">
              Export CSV · {counts.accepted} accepted
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" size="sm" icon={<FileDown className="size-3.5" />} onClick={downloadAll} title="Every suggestion applied, whatever you accepted or rejected.">
                All suggestions
              </Button>
              <Button variant="ghost" size="sm" icon={<RotateCcw className="size-3.5" />} onClick={reset}>New run</Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" className="w-full" icon={<RotateCcw className="size-4" />} onClick={reset}>Start a new run</Button>
        )
      }
    >
      {corrections.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <CircleCheck className="size-10 text-ok" aria-hidden />
          <p className="text-sm font-medium text-ink">Every stop already looks right.</p>
          <p className="text-xs text-ink-3">No coordinates changed between your file and the server's output.</p>
        </div>
      ) : (
        <>
          {/* Progress of the review */}
          <div>
            <div className="flex items-baseline justify-between text-sm">
              <span className="cond text-[15px] font-semibold text-ink">Reviewed <span className="tabular">{reviewed}</span> of <span className="tabular">{corrections.length}</span></span>
              <span className="text-xs text-ink-3 tabular">{counts.accepted} accepted · {counts.rejected} rejected</span>
            </div>
            <div className="mt-2.5">
              <Tally label="Review progress" cells={corrections.map((x) => { const d = decisions[x.locationId]; return d === 'accepted' ? 'ok' : d === 'rejected' ? 'bad' : 'pending' })} />
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="success" icon={<Check className="size-3.5" />} onClick={() => decideAll('accepted')} disabled={!counts.pending}>Accept all pending</Button>
              <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => decideAll('rejected')} disabled={!counts.pending}>Reject pending</Button>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2">
            <Segmented
              label="Filter corrections"
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: `All ${corrections.length}` },
                { value: 'pending', label: `Pending ${counts.pending}` },
                { value: 'accepted', label: `Accepted ${counts.accepted}` },
                { value: 'rejected', label: `Rejected ${counts.rejected}` },
              ]}
            />
          </div>
          <p className="mt-2 text-[11px] text-ink-3">Sorted by distance moved, largest first.</p>

          <ul className="mt-2 border-t border-rule" aria-label="Corrections">
            {visible.map((c) => (
              <CorrectionRow
                key={c.locationId}
                c={c}
                decision={decisions[c.locationId] ?? 'pending'}
                selected={c.locationId === selectedId}
                maxDist={maxDist}
                onSelect={() => select(c.locationId)}
                onDecide={(d) => decide(c.locationId, d)}
              />
            ))}
            {visible.length === 0 && <li className="hatch py-6 text-center text-xs text-ink-3">No {filter} corrections.</li>}
          </ul>
        </>
      )}
    </SidePanel>
  )
}

function CorrectionRow({ c, decision, selected, maxDist, onSelect, onDecide }: {
  c: Correction; decision: Decision; selected: boolean; maxDist: number; onSelect: () => void; onDecide: (d: Decision) => void
}) {
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => { if (selected) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [selected])
  return (
    <li
      ref={ref}
      aria-current={selected ? 'true' : undefined}
      data-testid={`correction-${c.locationId}`}
      className={clsx(
        'group relative border-b border-rule py-3 pl-3 pr-1 transition-colors duration-150',
        selected ? 'bg-mark-soft before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-mark' : 'hover:bg-mark-soft',
      )}
    >
      <div className="flex items-start gap-3">
        <button
          onClick={onSelect}
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
          title="Show on map"
        >
          <span className={clsx('mt-[5px] size-2.5 shrink-0 rounded-full border-[1.5px]', decision === 'accepted' ? 'border-ok bg-ok' : decision === 'rejected' ? 'border-bad' : 'border-mark')} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="cond truncate text-[15px] font-semibold text-ink">{c.name}</span>
              {decision !== 'pending' && <Badge tone={decision === 'accepted' ? 'ok' : 'bad'}>{decision}</Badge>}
            </span>
            <span className="mt-0.5 block font-mono text-[11px] text-ink-3">
              ID {c.locationId} · on {c.routeIds.length} route{c.routeIds.length === 1 ? '' : 's'}
            </span>
            <span className="mt-2 flex items-center gap-2">
              <span className="relative h-[3px] flex-1 overflow-hidden bg-rule" aria-hidden>
                <span className="absolute inset-y-0 left-0 bg-mark" style={{ width: `${(c.distance / maxDist) * 100}%` }} />
              </span>
              <span className="whitespace-nowrap text-right font-mono text-[11px] text-ink-2 tabular">{formatDistance(c.distance)}</span>
            </span>
          </span>
        </button>
        <div className="flex shrink-0 gap-1">
          <button
            onClick={() => onDecide('accepted')}
            aria-label={`Accept correction for ${c.name}`}
            aria-pressed={decision === 'accepted'}
            className={clsx('flex size-8 items-center justify-center rounded-[2px] border transition-colors', decision === 'accepted' ? 'border-ok bg-ok text-paper' : 'border-rule-strong text-ink-2 hover:border-ok hover:text-ok')}
          >
            <Check className="size-4" />
          </button>
          <button
            onClick={() => onDecide('rejected')}
            aria-label={`Reject correction for ${c.name}`}
            aria-pressed={decision === 'rejected'}
            className={clsx('flex size-8 items-center justify-center rounded-[2px] border transition-colors', decision === 'rejected' ? 'border-bad bg-bad text-paper' : 'border-rule-strong text-ink-2 hover:border-bad hover:text-bad')}
          >
            <X className="size-4" />
          </button>
        </div>
      </div>
      {selected && (
        <motion.dl initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 overflow-hidden border-t border-rule pt-3 font-mono text-[11px]">
          <dt className="text-ink-3">From</dt><dd className="text-ink-2 tabular">{formatCoord(c.from.lat)}, {formatCoord(c.from.lon)}</dd>
          <dt className="text-ink-3">To</dt><dd className="text-ink tabular">{formatCoord(c.to.lat)}, {formatCoord(c.to.lon)}</dd>
        </motion.dl>
      )}
    </li>
  )
}

/** J/K or arrows to move, A accept, R reject, Z undo. */
function useReviewShortcuts(visible: Correction[]) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return
      if (document.querySelector('[aria-modal="true"]')) return
      const s = useFix.getState()
      const i = visible.findIndex((c) => c.locationId === s.selectedId)
      const move = (d: number) => {
        if (!visible.length) return
        const next = visible[(i + d + visible.length) % visible.length]
        s.select(next.locationId)
      }
      const key = e.key.toLowerCase()
      if (key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(1) }
      else if (key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
      else if (key === 'a' && s.selectedId) { s.decide(s.selectedId, 'accepted'); move(1) }
      else if (key === 'r' && s.selectedId) { s.decide(s.selectedId, 'rejected'); move(1) }
      else if (key === 'z') s.undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible])
}
