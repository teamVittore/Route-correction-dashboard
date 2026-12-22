import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import clsx from 'clsx'
import { Maximize2, Minus, Plus, X } from 'lucide-react'
import { useMap } from '../../map/MapProvider'
import { setSource } from '../../map/layers'
import { useUi } from '../../store/ui'
import { useFix } from '../../store/fix'
import { useData } from '../../store/data'
import { prefersReducedMotion } from '../../map/camera'
import { Segmented } from '../../components/ui'

/* ---------------- Map controls ---------------- */
export function MapControls() {
  const { map } = useMap()
  const refit = useUi((s) => s.refit)
  const hasData = useData((s) => !!s.original)
  const d = prefersReducedMotion() ? 0 : 250
  return (
    <div className="paper pointer-events-auto fixed bottom-[46px] right-3 z-20 flex flex-col border border-rule-strong max-[900px]:bottom-[calc(52vh+12px)]">
      <CtlButton label="Zoom in" onClick={() => map?.zoomIn({ duration: d })}><Plus className="size-4" /></CtlButton>
      <CtlButton label="Zoom out" onClick={() => map?.zoomOut({ duration: d })}><Minus className="size-4" /></CtlButton>
      <CtlButton label="Fit to content" onClick={refit} disabled={!hasData}><Maximize2 className="size-3.5" /></CtlButton>
    </div>
  )
}

function CtlButton({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex size-9 items-center justify-center border-b border-rule text-ink-2 transition-colors last:border-b-0 hover:bg-mark-soft hover:text-ink disabled:opacity-35"
    >
      {children}
    </button>
  )
}

/* ---------------- Graticule + coordinate ticks around the map area ---------------- */
const STEPS = [0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10]
function niceStep(span: number, target = 5) {
  const raw = span / target
  return STEPS.find((s) => s >= raw) ?? 10
}
const decimals = (step: number) => Math.max(0, Math.min(3, Math.ceil(-Math.log10(step) + 0.001)))

type Tick = { pos: number; label: string }

/** Draws the sheet frame: inner border, lat/lon ticks in the margins, and a faint graticule on the map. */
export function MapFrame({ ticks: showTicks = true }: { ticks?: boolean }) {
  const { map, styleVersion } = useMap()
  const [ticks, setTicks] = useState<{ x: Tick[]; y: Tick[]; box: { l: number; t: number; r: number; b: number } } | null>(null)

  useEffect(() => {
    if (!map) return
    let raf = 0
    const compute = () => {
      raf = 0
      const c = map.getContainer()
      const W = c.clientWidth, H = c.clientHeight
      const desktop = W >= 900
      const box = { l: desktop ? 400 : 0, t: desktop ? 52 : 92, r: W, b: desktop ? H - 34 : Math.round(H * 0.48) }
      const pad = 10
      const tl = map.unproject([box.l + pad, box.t + pad])
      const br = map.unproject([box.r - pad, box.b - pad])
      const lonStep = niceStep(br.lng - tl.lng)
      const latStep = niceStep(tl.lat - br.lat, 4)
      const x: Tick[] = []
      const y: Tick[] = []
      const dx = decimals(lonStep), dy = decimals(latStep)
      for (let lon = Math.ceil(tl.lng / lonStep) * lonStep; lon <= br.lng; lon += lonStep) {
        x.push({ pos: map.project([lon, tl.lat]).x, label: `${lon.toFixed(dx)}°E` })
      }
      for (let lat = Math.ceil(br.lat / latStep) * latStep; lat <= tl.lat; lat += latStep) {
        y.push({ pos: map.project([tl.lng, lat]).y, label: `${lat.toFixed(dy)}°N` })
      }
      setTicks({ x, y, box })

      // graticule lines on the map itself
      const lines: GeoJSON.Feature[] = []
      const s = br.lat - latStep * 2, n = tl.lat + latStep * 2, w = tl.lng - lonStep * 2, e = br.lng + lonStep * 2
      for (let lon = Math.ceil(w / lonStep) * lonStep; lon <= e; lon += lonStep) lines.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[lon, s], [lon, n]] } })
      for (let lat = Math.ceil(s / latStep) * latStep; lat <= n; lat += latStep) lines.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[w, lat], [e, lat]] } })
      setSource(map, 'graticule', { type: 'FeatureCollection', features: lines })
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(compute) }
    compute()
    map.on('move', schedule)
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(raf)
      map.off('move', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [map, styleVersion])

  if (!ticks || !showTicks) return null
  const { box } = ticks
  const inset = 10
  return (
    <div className="pointer-events-none fixed inset-0 z-[5]" aria-hidden>
      {/* inner neat line */}
      <div
        className="absolute border border-rule-strong"
        style={{ left: box.l + inset, top: box.t + inset, width: box.r - box.l - inset * 2, height: box.b - box.t - inset * 2 }}
      />
      {ticks.x.map((t) => t.pos > box.l + inset + 30 && t.pos < box.r - inset - 30 && (
        <div key={`x${t.label}`} className="absolute" style={{ left: t.pos, top: box.t + inset }}>
          <span className="absolute left-0 top-0 h-2 w-px bg-ink" />
          <span className="absolute left-1 top-1 whitespace-nowrap font-mono text-[10px] text-ink-2">{t.label}</span>
          <span className="absolute left-0 h-2 w-px bg-ink" style={{ top: box.b - box.t - inset * 2 - 8 }} />
        </div>
      ))}
      {ticks.y.map((t) => t.pos > box.t + inset + 24 && t.pos < box.b - inset - 24 && (
        <div key={`y${t.label}`} className="absolute" style={{ top: t.pos, left: box.l + inset }}>
          <span className="absolute left-0 top-0 h-px w-2 bg-ink" />
          <span className="absolute left-2.5 -top-[7px] whitespace-nowrap font-mono text-[10px] text-ink-2">{t.label}</span>
          <span className="absolute top-0 h-px w-2 bg-ink" style={{ left: box.r - box.l - inset * 2 - 8 }} />
        </div>
      ))}
    </div>
  )
}

/* ---------------- Footer marginalia: file, legend, cursor, scale ---------------- */
export function SheetFooter() {
  const { map, offline } = useMap()
  const mode = useUi((s) => s.mode)
  const phase = useFix((s) => s.phase)
  const ds = useData((s) => s.original)
  const [cursor, setCursor] = useState<{ lat: number; lon: number } | null>(null)
  const [scale, setScale] = useState<{ px: number; label: string }>({ px: 80, label: '—' })
  const [zoom, setZoom] = useState(0)
  const raf = useRef(0)

  useEffect(() => {
    if (!map) return
    const onMove = (e: { lngLat: { lat: number; lng: number } }) => setCursor({ lat: e.lngLat.lat, lon: e.lngLat.lng })
    const onLeave = () => setCursor(null)
    const update = () => {
      raf.current = 0
      const z = map.getZoom()
      const lat = map.getCenter().lat
      const mpp = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** z)
      const target = mpp * 90
      const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000].find((v) => v >= target) ?? 100000
      setScale({ px: nice / mpp, label: nice >= 1000 ? `${nice / 1000} km` : `${nice} m` })
      setZoom(z)
    }
    const schedule = () => { if (!raf.current) raf.current = requestAnimationFrame(update) }
    update()
    map.on('mousemove', onMove)
    map.on('mouseout', onLeave)
    map.on('move', schedule)
    return () => { map.off('mousemove', onMove); map.off('mouseout', onLeave); map.off('move', schedule); cancelAnimationFrame(raf.current) }
  }, [map])

  let legend: { swatch: React.ReactNode; label: string }[]
  if (mode === 'fix' && ds && phase !== 'setup') {
    legend = [
      { swatch: <span className="h-[2px] w-5 bg-[repeating-linear-gradient(90deg,var(--bad)_0_4px,transparent_4px_7px)]" />, label: 'Before' },
      { swatch: <span className="h-[3px] w-5 bg-mark" />, label: 'After' },
      { swatch: <span className="size-3 rounded-full border-[1.5px] border-mark" />, label: 'Old stop' },
      { swatch: <span className="size-2.5 rounded-full bg-mark" />, label: 'New stop' },
      { swatch: <span className="size-2.5 rounded-full bg-ok" />, label: 'Accepted' },
    ]
  } else if (mode === 'order' && ds) {
    legend = [
      { swatch: <span className="h-[2px] w-5 bg-ink" />, label: 'Official order' },
      { swatch: <span className="h-[2px] w-5 bg-[repeating-linear-gradient(90deg,var(--warn)_0_4px,transparent_4px_7px)]" />, label: 'Suggested order' },
    ]
  } else if (mode === 'stops') {
    legend = [
      { swatch: <span className="h-[3px] w-5 bg-warn" />, label: 'Route' },
      { swatch: <span className="size-3 rounded-full border-2 border-ink bg-paper" />, label: 'Stop' },
      { swatch: <span className="size-3 rounded-full border-2 border-ink bg-paper ring-2 ring-mark ring-offset-1 ring-offset-paper" />, label: 'Corrected' },
      { swatch: <span className="size-3 rounded-full border-2 border-warn bg-warn" />, label: 'New stop' },
      { swatch: <span className="h-[3px] w-5 rounded-full bg-[linear-gradient(90deg,#ff6d00,#ffb300,#d84315)]" />, label: 'GPS trail' },
    ]
  } else {
    legend = [
      { swatch: <span className="h-[2px] w-5 bg-ink" />, label: 'Route' },
      { swatch: <span className="size-2.5 rounded-full border-[1.5px] border-ink" />, label: 'Stop' },
    ]
  }

  return (
    <motion.footer
      initial={{ y: '100%' }}
      animate={{ y: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.2 } }}
      exit={{ y: '100%', transition: { duration: 0.25 } }}
      className="paper fixed inset-x-0 bottom-0 z-30 hidden h-[34px] items-center border-t border-rule-strong font-mono text-[11px] text-ink-2 min-[900px]:flex"
    >
      <div className="flex h-full w-[400px] shrink-0 items-center gap-2 border-r border-rule-strong px-5">
        <span className="text-ink-3">SHEET</span>
        <span className="truncate text-ink">{ds ? ds.fileName : 'no file loaded'}</span>
      </div>
      <div className="flex items-center gap-4 px-4" aria-label="Map legend">
        {legend.map((l) => <span key={l.label} className="flex items-center gap-1.5">{l.swatch}{l.label}</span>)}
        {offline && <span className="text-warn" role="status">basemap offline</span>}
      </div>
      <div className="ml-auto flex h-full items-center">
        <span className="w-[190px] border-l border-rule px-3 tabular" aria-live="off">
          {cursor ? `${cursor.lat.toFixed(5)}°N ${cursor.lon.toFixed(5)}°E` : '—'}
        </span>
        <span className="border-l border-rule px-3 tabular">Z {zoom.toFixed(1)}</span>
        <span className="flex h-full items-center gap-2 border-l border-rule px-3" aria-label={`Scale bar ${scale.label}`}>
          <span className="relative h-1.5 border-x border-b border-ink" style={{ width: Math.round(scale.px) }}>
            <span className="absolute inset-y-0 left-0 w-1/2 bg-ink" />
          </span>
          <span className="tabular">{scale.label}</span>
        </span>
      </div>
    </motion.footer>
  )
}

/* ---------------- Toasts: paper slips ---------------- */
export function Toaster() {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismiss)
  const rule = { info: 'bg-ink', success: 'bg-ok', warning: 'bg-warn', error: 'bg-bad' }
  return (
    <div className="pointer-events-none fixed right-3 top-[64px] z-50 flex w-[min(360px,calc(100vw-24px))] flex-col gap-2 max-[900px]:top-[104px]" aria-live="polite" role="status">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: 16 }}
            transition={{ duration: 0.2 }}
            className="paper pointer-events-auto flex items-stretch border border-rule-strong shadow-[3px_3px_0_var(--rule)]"
          >
            <span className={clsx('w-1 shrink-0', rule[t.tone])} aria-hidden />
            <div className="min-w-0 flex-1 px-3 py-2.5">
              <p className="cond text-[14px] font-semibold text-ink">{t.title}</p>
              {t.message && <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">{t.message}</p>}
            </div>
            <button onClick={() => dismiss(t.id)} className="px-2 text-ink-3 hover:text-ink" aria-label="Dismiss notification">
              <X className="size-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

/** Before / After / Both, floating at the top of the map while corrections exist. */
export function CompareSwitch() {
  const mode = useUi((s) => s.mode)
  const phase = useFix((s) => s.phase)
  const compare = useFix((s) => s.compare)
  const setCompare = useFix((s) => s.setCompare)
  const corrected = useData((s) => s.corrected)
  const hasChanges = useFix((s) => s.corrections.length > 0) || (phase !== 'review' && !!corrected)
  if (mode !== 'fix' || phase === 'setup' || !hasChanges) return null
  return (
    <div className="paper pointer-events-auto fixed left-3 top-[104px] z-20 flex items-center gap-2 border border-rule-strong py-1 pl-2.5 pr-1 min-[900px]:left-[416px] min-[900px]:top-[64px]">
      <span className="label">Routes</span>
      <Segmented
        label="Show routes before or after correction"
        size="sm"
        value={compare}
        onChange={setCompare}
        options={[
          { value: 'before', label: 'Before' },
          { value: 'after', label: 'After' },
          { value: 'both', label: 'Both' },
        ]}
      />
    </div>
  )
}
