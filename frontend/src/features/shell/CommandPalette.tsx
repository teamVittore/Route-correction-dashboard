import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { History, Keyboard, ListOrdered, MapPin, MapPinPlus, Maximize2, Moon, Plug, Route as RouteIcon, Search, WandSparkles } from 'lucide-react'
import { useUi } from '../../store/ui'
import { useData } from '../../store/data'
import { useFix } from '../../store/fix'
import { useSession } from '../../store/session'
import { useMap } from '../../map/MapProvider'
import { flyToPoint } from '../../map/camera'
import { Modal } from '../../components/Modal'
import { Kbd } from '../../components/ui'
import { isTyping } from '../../lib/hooks'

type Item = { id: string; group: string; label: string; hint?: string; icon: ReactNode; run: () => void }

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  const setOpen = useUi((s) => s.setPalette)
  const ds = useData((s) => s.corrected ?? s.original)
  const { map } = useMap()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(!useUi.getState().paletteOpen) }
      else if (e.key === '/' && !isTyping(e) && !useUi.getState().paletteOpen) { e.preventDefault(); setOpen(true) }
      else if (e.key === '?' && !isTyping(e)) { e.preventDefault(); useUi.getState().setShortcuts(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  useEffect(() => { if (open) { setQ(''); setActive(0) } }, [open])

  const items = useMemo<Item[]>(() => {
    const ui = useUi.getState()
    const close = () => setOpen(false)
    const base: Item[] = [
      { id: 'mode-fix', group: 'Go to', label: 'Fix stops', icon: <WandSparkles className="size-4" />, run: () => { ui.setMode('fix'); close() } },
      { id: 'mode-order', group: 'Go to', label: 'Stop order', icon: <ListOrdered className="size-4" />, run: () => { ui.setMode('order'); close() } },
      { id: 'mode-stops', group: 'Go to', label: 'New stops', icon: <MapPinPlus className="size-4" />, run: () => { ui.setMode('stops'); close() } },
      { id: 'mode-jobs', group: 'Go to', label: 'Jobs', icon: <History className="size-4" />, run: () => { ui.setMode('jobs'); close() } },
      { id: 'fit', group: 'Actions', label: 'Fit map to content', icon: <Maximize2 className="size-4" />, run: () => { ui.refit(); close() } },
      { id: 'connect', group: 'Actions', label: 'Connection settings', icon: <Plug className="size-4" />, run: () => { close(); useSession.getState().set({ connectOpen: true }) } },
      { id: 'theme', group: 'Actions', label: 'Toggle light / dark theme', icon: <Moon className="size-4" />, run: () => { useSession.getState().toggleTheme(); close() } },
      { id: 'keys', group: 'Actions', label: 'Keyboard shortcuts', icon: <Keyboard className="size-4" />, run: () => { close(); ui.setShortcuts(true) } },
    ]
    if (!ds) return base
    const routes: Item[] = ds.routes.map((r) => ({
      id: `route-${r.id}`, group: 'Routes', label: r.name, hint: `Route ${r.id} · ${r.stops.length} stops`,
      icon: <RouteIcon className="size-4" />,
      run: () => { ui.setMode('order'); useData.getState().selectRoute(r.id); close() },
    }))
    const stops: Item[] = [...ds.stops.values()].map((s) => ({
      id: `stop-${s.locationId}`, group: 'Stops', label: s.name, hint: `ID ${s.locationId} · ${s.routeIds.length} route${s.routeIds.length > 1 ? 's' : ''}`,
      icon: <MapPin className="size-4" />,
      run: () => {
        close()
        const fix = useFix.getState()
        const c = fix.corrections.find((x) => x.locationId === s.locationId)
        if (fix.phase === 'review' && c && ui.mode === 'fix') fix.select(c.locationId)
        else if (map) flyToPoint(map, s, 15)
      },
    }))
    return [...base, ...routes, ...stops]
  }, [ds, map, setOpen])

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = s ? items.filter((i) => `${i.label} ${i.hint ?? ''} ${i.group}`.toLowerCase().includes(s)) : items.filter((i) => i.group !== 'Stops')
    return list.slice(0, 60)
  }, [q, items])

  useEffect(() => { setActive(0) }, [q])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(filtered.length - 1, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); filtered[active]?.run() }
  }

  let lastGroup = ''
  return (
    <Modal open={open} onClose={() => setOpen(false)} label="Command palette" variant="top" className="w-full max-w-[560px]">
      <div className="flex items-center gap-3 border-b border-rule px-4">
        <Search className="size-5 text-ink-3" aria-hidden />
        <input
          data-autofocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search routes, stops and actions…"
          aria-label="Search routes, stops and actions"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={filtered[active] ? `pi-${filtered[active].id}` : undefined}
          className="h-14 flex-1 bg-transparent text-[15px] text-ink placeholder:text-ink-3 outline-none focus-visible:outline-none"
        />
        <Kbd>Esc</Kbd>
      </div>
      <ul id="palette-list" role="listbox" className="scroll-area max-h-[min(60vh,440px)] p-2">
        {filtered.length === 0 && <li className="px-3 py-8 text-center text-sm text-ink-3">No matches for "{q}"</li>}
        {filtered.map((it, i) => {
          const header = it.group !== lastGroup ? (lastGroup = it.group) : null
          return (
            <li key={it.id} role="presentation">
              {header && <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">{header}</div>}
              <div
                id={`pi-${it.id}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={it.run}
                className={clsx('flex cursor-pointer items-center gap-3 rounded-[2px] px-3 py-2.5', i === active ? 'bg-mark-soft text-ink' : 'text-ink-2')}
              >
                <span className={clsx(i === active ? 'text-mark' : 'text-ink-3')}>{it.icon}</span>
                <span className="flex-1 truncate text-sm">{it.label}</span>
                {it.hint && <span className="truncate text-xs text-ink-3">{it.hint}</span>}
              </div>
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}

export function ShortcutsDialog() {
  const open = useUi((s) => s.shortcutsOpen)
  const setOpen = useUi((s) => s.setShortcuts)
  const rows: [string[], string][] = [
    [['Ctrl', 'K'], 'Search routes, stops and actions'],
    [['/'], 'Open search'],
    [['J'], 'Next correction (or ↓)'],
    [['K'], 'Previous correction (or ↑)'],
    [['A'], 'Accept selected correction'],
    [['R'], 'Reject selected correction'],
    [['Z'], 'Undo last decision'],
    [['?'], 'Show this help'],
    [['Esc'], 'Close dialogs'],
  ]
  return (
    <Modal open={open} onClose={() => setOpen(false)} label="Keyboard shortcuts" className="w-full max-w-[420px]">
      <div className="border-b border-rule px-6 py-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-ink"><Keyboard className="size-5 text-mark" />Keyboard shortcuts</h2>
      </div>
      <dl className="space-y-2.5 px-6 py-5">
        {rows.map(([keys, label]) => (
          <div key={label} className="flex items-center justify-between gap-4 text-sm">
            <dt className="text-ink-2">{label}</dt>
            <dd className="flex gap-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dd>
          </div>
        ))}
      </dl>
      <div className="border-t border-rule px-6 py-4">
        <button data-autofocus onClick={() => setOpen(false)} className="h-10 w-full rounded-[2px] bg-paper-2 text-sm font-medium text-ink hover:bg-mark-soft">Got it</button>
      </div>
    </Modal>
  )
}
