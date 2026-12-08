import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { AlertCircle, DatabaseZap, FileSpreadsheet, LoaderCircle } from 'lucide-react'
import { Badge, Button, SmoothScroll } from '../../components/ui'
import { applyUpload, describeLedgerError, previewUpload, type UploadAction, type UploadPreview } from '../../lib/api/corrections'
import { parseCorrectedCsv, UploadError, type CorrectedUpload } from '../../lib/correctedCsv'
import { formatDistance } from '../../lib/geo'

export const UPLOAD_ACCEPT = '.csv,.tsv,.txt,text/csv,text/tab-separated-values'
const MAX_SHOWN = 2000

export type Picked = { upload: CorrectedUpload } | { error: string; hint?: string; fileName: string }

export async function readCorrectedFile(file: File): Promise<Picked> {
  try {
    return { upload: parseCorrectedCsv(await file.text(), file.name) }
  } catch (e) {
    if (e instanceof UploadError) return { error: e.message, hint: e.hint, fileName: file.name }
    return { error: 'Could not read the file.', fileName: file.name }
  }
}

const ACTION: Record<UploadAction, { label: string; tone: 'ok' | 'brand' | 'neutral' | 'bad' }> = {
  update: { label: 'Update', tone: 'brand' },
  unchanged: { label: 'Same', tone: 'neutral' },
  error: { label: 'Error', tone: 'bad' },
}

/**
 * After a file is chosen: the server matches each location_id with route_stop_corrections (read only)
 * and shows what will change; on confirm it sets the corrected position on every route stop of that location.
 */
export function UploadPanel({ picked, onDone, onCancel, onPickAgain }: {
  picked: Picked
  onDone: (message: string) => void
  onCancel: () => void
  onPickAgain: () => void
}) {
  const upload = 'upload' in picked ? picked.upload : null
  const [preview, setPreview] = useState<{ status: 'loading' | 'ready' | 'error'; data?: UploadPreview; error?: string }>({ status: 'loading' })
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!upload) return
    const ctl = new AbortController()
    setPreview({ status: 'loading' })
    previewUpload(upload.rows, ctl.signal)
      .then((data) => { setPreview({ status: 'ready', data }); setOnlyErrors(false) })
      .catch((e) => { const m = describeLedgerError(e); if (m) setPreview({ status: 'error', error: m }) })
    return () => ctl.abort()
  }, [upload, retry])

  const shown = useMemo(() => {
    const rows = preview.data?.rows ?? []
    return onlyErrors ? rows.filter((r) => r.action === 'error') : rows
  }, [preview.data, onlyErrors])

  if (!upload) {
    const p = picked as Extract<Picked, { error: string }>
    return (
      <Centered>
        <p className="flex items-center gap-2 cond text-[19px] font-semibold text-ink"><AlertCircle className="size-5 text-bad" aria-hidden /> Could not use {p.fileName}</p>
        <p className="mt-2 text-[13.5px] text-ink">{p.error}</p>
        {p.hint && <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{p.hint}</p>}
        <div className="mt-5 flex gap-2">
          <Button variant="primary" size="sm" onClick={onPickAgain}>Choose another file</Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        </div>
      </Centered>
    )
  }

  if (preview.status !== 'ready' || !preview.data) {
    return (
      <Centered>
        <p className="flex items-center gap-2 cond text-[19px] font-semibold text-ink"><FileSpreadsheet className="size-5 text-mark" aria-hidden /> {upload.fileName}</p>
        <p className="mt-1 font-mono text-[12px] text-ink-3 tabular">{upload.rows.length} row{upload.rows.length === 1 ? '' : 's'} read from the file; matched by location_id</p>
        {preview.status === 'loading' ? (
          <p className="mt-5 flex items-center gap-2 text-[13px] text-ink-2" role="status"><LoaderCircle className="size-4 animate-spin" aria-hidden /> Checking the rows against the database…</p>
        ) : (
          <>
            <p className="mt-5 border-l-2 border-bad py-1 pl-3 text-[13px] text-ink" role="alert">{preview.error}</p>
            <div className="mt-5 flex gap-2">
              <Button size="sm" onClick={() => setRetry((n) => n + 1)}>Retry</Button>
              <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
            </div>
          </>
        )}
      </Centered>
    )
  }

  const { counts } = preview.data
  const writable = counts.update
  const stopRows = (preview.data.rows).reduce((n, r) => n + (r.action === 'update' ? r.stop_rows : 0), 0)

  const save = async () => {
    setSaving(true)
    setSaveError('')
    try {
      const r = await applyUpload(upload.rows, counts.error > 0)
      const parts = [`Saved ${upload.fileName}: ${r.locations_updated} location${r.locations_updated === 1 ? '' : 's'} updated across ${r.stop_rows_updated} route stop${r.stop_rows_updated === 1 ? '' : 's'}`]
      if (r.unchanged) parts.push(`${r.unchanged} already the same`)
      if (r.skipped) parts.push(`${r.skipped} skipped with errors`)
      onDone(parts.join(', ') + '.')
    } catch (e) {
      setSaveError(describeLedgerError(e))
      setSaving(false)
    }
  }

  const cols = 'grid grid-cols-[64px_minmax(0,1fr)_64px_minmax(0,1.4fr)_86px_86px_86px_86px_64px_64px] items-center gap-2.5'
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-rule px-6 py-3 sm:px-7">
        <span className="flex items-center gap-2 text-[13px] text-ink"><FileSpreadsheet className="size-4 text-mark" aria-hidden /> {upload.fileName}</span>
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone="brand">{counts.update} update</Badge>
          <Badge>{counts.unchanged} same</Badge>
          {counts.error > 0 && <Badge tone="bad">{counts.error} error{counts.error === 1 ? '' : 's'}</Badge>}
        </span>
        {counts.error > 0 && (
          <label className="flex items-center gap-1.5 text-[12.5px] text-ink-2">
            <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> Only errors
          </label>
        )}
      </div>
      {upload.warnings.map((w) => <p key={w} className="mx-6 mt-2 border-l-2 border-warn py-0.5 pl-3 text-[12.5px] text-ink-2 sm:mx-7">{w}</p>)}

      <div className={clsx(cols, 'hidden px-7 py-2 md:grid')} aria-hidden>
        {['', 'District', 'Location', 'Location name', 'Orig. lat', 'Orig. long', 'Corr. lat', 'Corr. long', 'Stops', 'Shift'].map((c, i) => (
          <span key={i} className={clsx('label', i >= 4 && 'text-right')}>{c}</span>
        ))}
      </div>
      <SmoothScroll className="min-h-0 flex-1 border-t border-rule" label="Rows to write">
        <ul>
          {shown.slice(0, MAX_SHOWN).map((r) => (
            <li key={r.row} className={clsx('border-b border-rule', r.action === 'error' && 'bg-bad/5')}>
              <div className={clsx(cols, 'px-7 py-2 font-mono text-[12px] tabular text-ink max-md:grid-cols-[44px_1fr]')}>
                <span title={r.error ?? undefined}><Badge tone={ACTION[r.action].tone}>{ACTION[r.action].label}</Badge></span>
                <span className="truncate font-sans text-ink-2" title={r.district_name ?? ''}>{r.district_name ?? '—'}</span>
                <span className="max-md:hidden">{r.location_id}</span>
                <span className="truncate font-sans max-md:hidden" title={r.location_name ?? ''}>{r.location_name ?? '—'}</span>
                <span className="text-right text-ink-3 max-md:hidden">{r.latitude === null ? '—' : r.latitude.toFixed(7)}</span>
                <span className="text-right text-ink-3 max-md:hidden">{r.longitude === null ? '—' : r.longitude.toFixed(7)}</span>
                <span className="text-right max-md:hidden">{r.corrected_latitude.toFixed(7)}</span>
                <span className="text-right max-md:hidden">{r.corrected_longitude.toFixed(7)}</span>
                <span className="text-right max-md:hidden" title={`${r.stop_rows} stop${r.stop_rows === 1 ? '' : 's'} on ${r.route_count} route${r.route_count === 1 ? '' : 's'}`}>{r.stop_rows}</span>
                <span className="text-right text-mark max-md:hidden">{r.shift_m === null ? '—' : formatDistance(r.shift_m)}</span>
              </div>
              {r.error && <p className="-mt-1 px-7 pb-2 pl-[95px] text-[12px] text-bad">Row {r.row}: {r.error}</p>}
            </li>
          ))}
        </ul>
        {shown.length > MAX_SHOWN && <p className="px-7 py-3 text-[12px] text-ink-3">Showing the first {MAX_SHOWN} of {shown.length} rows; all of them are written.</p>}
      </SmoothScroll>

      <div className="flex flex-wrap items-center gap-2 border-t border-rule px-6 py-3 sm:px-7">
        {saveError && <p className="mr-auto basis-full border-l-2 border-bad py-1 pl-3 text-[13px] text-ink" role="alert">{saveError}</p>}
        <p className="mr-auto text-[12.5px] text-ink-2">
          {writable
            ? <>Updates corrected lat / long for {writable} location{writable === 1 ? '' : 's'} on {stopRows} route stop{stopRows === 1 ? '' : 's'} in <code className="font-mono text-[11.5px]">route_stop_corrections</code>{counts.error ? `; ${counts.error} location${counts.error === 1 ? '' : 's'} with errors will be skipped` : ''}.</>
            : 'Nothing to write: every location is unchanged or has an error.'}
        </p>
        <Button variant="ghost" size="sm" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" icon={<DatabaseZap className="size-3.5" />} loading={saving} disabled={!writable} onClick={() => void save()} data-testid="upload-save">
          {counts.error ? `Update ${writable} valid location${writable === 1 ? '' : 's'}` : 'Update table'}
        </Button>
      </div>
    </div>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center px-6 py-8">
      <div className="w-full max-w-[480px]">{children}</div>
    </div>
  )
}
