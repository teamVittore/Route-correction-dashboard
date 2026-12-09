import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { Check, ChevronDown, Search } from 'lucide-react'

export type SelectOption<T> = { value: T; label: string; hint?: ReactNode }

/**
 * Themed dropdown (the native <select> popup ignores the app's colours). The list is portalled
 * to <body> so it is not clipped by the frosted windows; long lists get a search box.
 */
export function Select<T extends string | number>({
  value, onChange, options, label, placeholder = 'Choose…', searchable, disabled, className, testId,
}: {
  value: T
  onChange: (v: T) => void
  options: SelectOption<T>[]
  label: string
  placeholder?: string
  /** Show a search box; defaults to true when there are more than 10 options. */
  searchable?: boolean
  disabled?: boolean
  className?: string
  testId?: string
}) {
  const id = useId()
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number; up: boolean } | null>(null)

  const withSearch = searchable ?? options.length > 10
  const selected = options.find((o) => o.value === value)
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options
  }, [options, query])

  const place = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < 220 && above > below
    setPos({ left: r.left, top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 240), maxHeight: Math.min(340, up ? above : below), up })
  }

  const openList = () => {
    if (disabled) return
    place()
    setQuery('')
    setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) btn.current?.focus()
  }
  const pick = (o: SelectOption<T>) => {
    onChange(o.value)
    close()
  }

  // Close on outside click; follow the button when the page scrolls or resizes.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (btn.current?.contains(t) || list.current?.parentElement?.contains(t)) return
      close(false)
    }
    const onMove = () => place()
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [open])

  useEffect(() => setActive(0), [query])
  useLayoutEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openList() }
      return
    }
    // Keep Escape from also closing the window behind the list.
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (e.key === 'Tab') { close(false); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(shown.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(shown.length - 1) }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) pick(shown[active]) }
  }

  return (
    <>
      <button
        ref={btn}
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={`${id}-list`}
        aria-activedescendant={open && !withSearch && shown[active] ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKey}
        className={clsx(
          'inline-flex h-8 min-w-0 items-center gap-2 rounded-[2px] border bg-transparent pl-2.5 pr-2 text-left text-[13px] transition-colors duration-150 disabled:opacity-40',
          open ? 'border-ink bg-mark-soft' : 'border-rule-strong hover:border-ink hover:bg-mark-soft',
          className,
        )}
        data-testid={testId}
      >
        <span className={clsx('min-w-0 flex-1 truncate', selected ? 'text-ink' : 'text-ink-3')}>{selected?.label ?? placeholder}</span>
        <ChevronDown className={clsx('size-3.5 shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-180')} aria-hidden />
      </button>
      {open && pos && createPortal(
        <div
          className="paper fixed z-[60] flex flex-col overflow-hidden rounded-[3px] border border-rule-strong shadow-[0_12px_32px_-8px_rgb(0_0_0/0.28)]"
          style={{ left: pos.left, width: pos.width, maxHeight: pos.maxHeight, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
        >
          {withSearch && (
            <label className="relative flex items-center border-b border-rule">
              <Search className="pointer-events-none absolute left-2.5 size-3.5 text-ink-3" aria-hidden />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKey}
                placeholder="Search"
                aria-label={`Search ${label.toLowerCase()}`}
                aria-controls={`${id}-list`}
                aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
                className="h-9 w-full bg-transparent pl-8 pr-2 text-[13px] text-ink outline-none placeholder:text-ink-3"
              />
            </label>
          )}
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label={label}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1"
            data-lenis-prevent
          >
            {shown.length === 0 && <li className="px-3 py-2 text-[12.5px] text-ink-3">No matches</li>}
            {shown.map((o, i) => {
              const isSel = o.value === value
              return (
                <li
                  key={String(o.value)}
                  id={`${id}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={isSel}
                  onPointerMove={() => setActive(i)}
                  onClick={() => pick(o)}
                  className={clsx(
                    'flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px]',
                    i === active ? 'bg-mark-soft text-ink' : 'text-ink-2',
                    isSel && 'font-semibold text-mark',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="shrink-0 font-mono text-[11px] text-ink-3 tabular">{o.hint}</span>}
                  <Check className={clsx('size-3.5 shrink-0', isSel ? 'text-mark' : 'invisible')} aria-hidden />
                </li>
              )
            })}
          </ul>
        </div>,
        document.body,
      )}
    </>
  )
}
