import { forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'
import Lenis from 'lenis'
import { LoaderCircle } from 'lucide-react'

/* ---------- Button: flat, square, ink ---------- */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
type Size = 'sm' | 'md' | 'lg'

const variants: Record<Variant, string> = {
  primary: 'bg-mark text-paper border border-mark hover:bg-[color-mix(in_oklab,var(--mark)_88%,black)]',
  secondary: 'bg-transparent text-ink border border-rule-strong hover:bg-mark-soft hover:border-ink',
  ghost: 'bg-transparent text-ink-2 border border-transparent hover:text-ink hover:bg-mark-soft',
  danger: 'bg-transparent text-bad border border-bad/60 hover:bg-bad/8',
  success: 'bg-transparent text-ok border border-ok/60 hover:bg-ok/8',
}
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-[15px] gap-2.5',
}

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant; size?: Size; loading?: boolean; icon?: ReactNode
}>(function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center rounded-[2px] font-cond font-semibold tracking-[0.02em] whitespace-nowrap select-none transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none',
        variants[variant], sizes[size], className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
})

export function IconButton({ label, className, children, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={clsx(
        'inline-flex size-8 items-center justify-center rounded-[2px] border transition-colors duration-150 disabled:opacity-35',
        active ? 'border-ink text-ink bg-mark-soft' : 'border-transparent text-ink-2 hover:text-ink hover:border-rule-strong',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

/* ---------- Badge: a rubber-stamp mark ---------- */
type Tone = 'brand' | 'ok' | 'warn' | 'bad' | 'neutral'
const tones: Record<Tone, string> = {
  brand: 'text-mark border-mark/70',
  ok: 'text-ok border-ok/70',
  warn: 'text-warn border-warn/70',
  bad: 'text-bad border-bad/70',
  neutral: 'text-ink-3 border-rule-strong',
}
export function Badge({ tone = 'neutral', icon, children, className }: { tone?: Tone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-px font-cond text-[10.5px] font-semibold uppercase tracking-[0.08em]', tones[tone], className)}>
      {icon}
      {children}
    </span>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="font-mono text-[10.5px] font-medium text-ink-3">[{children}]</kbd>
}

/* ---------- Segmented: bordered cells ---------- */
export function Segmented<T extends string>({
  value, onChange, options, label, size = 'md', full = false,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode; icon?: ReactNode }[]
  label: string
  size?: 'sm' | 'md'
  /** Stretch to the container's width, options sharing it equally. */
  full?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label} className={clsx('divide-x divide-rule-strong rounded-[2px] border border-rule-strong', full ? 'flex w-full' : 'inline-flex')}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={clsx(
              'inline-flex items-center gap-1.5 font-cond font-semibold transition-colors',
              full && 'min-w-0 flex-1 justify-center',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3.5 text-[13px]',
              active ? 'bg-ink text-paper' : 'text-ink-2 hover:bg-mark-soft hover:text-ink',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/* ---------- Switch ---------- */
export function Switch({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-snug text-ink-3">{description}</span>}
      </label>
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx('relative mt-0.5 h-5 w-9 shrink-0 rounded-[2px] border transition-colors duration-150', checked ? 'border-mark bg-mark' : 'border-rule-strong bg-transparent')}
      >
        <span className={clsx('absolute top-[2px] size-3.5 rounded-[1px] transition-transform duration-150', checked ? 'translate-x-[18px] bg-paper' : 'translate-x-[2px] bg-ink-3')} />
      </button>
    </div>
  )
}

/* ---------- Text field ---------- */
export const Field = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string; trailing?: ReactNode }>(
  function Field({ label, hint, error, trailing, className, id: idProp, ...rest }, ref) {
    const autoId = useId()
    const id = idProp ?? autoId
    return (
      <div className={className}>
        <label htmlFor={id} className="label mb-1.5 block">{label}</label>
        <div className={clsx('flex items-center rounded-[2px] border bg-paper transition-colors focus-within:border-ink', error ? 'border-bad' : 'border-rule-strong')}>
          <input
            ref={ref}
            id={id}
            aria-invalid={!!error}
            aria-describedby={hint || error ? `${id}-hint` : undefined}
            className="h-9 w-full min-w-0 bg-transparent px-2.5 font-mono text-[13px] text-ink placeholder:text-ink-3 outline-none focus-visible:outline-none"
            {...rest}
          />
          {trailing}
        </div>
        {(error || hint) && <p id={`${id}-hint`} className={clsx('mt-1.5 text-xs', error ? 'text-bad' : 'text-ink-3')}>{error || hint}</p>}
      </div>
    )
  },
)

/* ---------- Progress: thin ink bar ---------- */
export function Progress({ value, indeterminate, label }: { value: number; indeterminate?: boolean; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} className="relative h-1.5 w-full border border-rule-strong">
      <div className="absolute inset-y-0 left-0 bg-mark transition-[width] duration-500 ease-out" style={{ width: `${Math.max(1, Math.min(100, value))}%` }} />
      {indeterminate && <div className="blink absolute inset-y-0 w-1.5 bg-mark" style={{ left: `calc(${Math.min(99, value)}% + 2px)` }} />}
    </div>
  )
}

/** One cell per item, like tally marks on a field sheet. */
export function Tally({ cells, label }: { cells: ('done' | 'active' | 'queued' | 'ok' | 'bad' | 'pending' | 'skipped')[]; label: string }) {
  return (
    <div className="flex gap-[3px]" role="img" aria-label={label}>
      {cells.map((c, i) => (
        <span
          key={i}
          className={clsx('h-3 min-w-[6px] flex-1 border', {
            'border-ink bg-ink': c === 'done',
            'border-mark bg-mark blink': c === 'active',
            'border-rule-strong hatch': c === 'queued' || c === 'skipped',
            'border-ok bg-ok': c === 'ok',
            'border-bad bg-bad': c === 'bad',
            'border-rule-strong': c === 'pending',
          })}
        />
      ))}
    </div>
  )
}

/* ---------- Smooth-scrolling region (Lenis) ---------- */
export function SmoothScroll({ className, children, label }: { className?: string; children: ReactNode; label?: string }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!wrapper.current || !content.current) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const lenis = new Lenis({
      wrapper: wrapper.current,
      content: content.current,
      autoRaf: true,
      smoothWheel: true,
      duration: 0.9,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    })
    return () => lenis.destroy()
  }, [])
  return (
    <div ref={wrapper} className={clsx('scroll-area', className)} aria-label={label} tabIndex={label ? 0 : undefined}>
      <div ref={content}>{children}</div>
    </div>
  )
}

/* ---------- Figure: a ledger number with a caption ---------- */
export function Stat({ label, value, tone, sub }: { label: string; value: ReactNode; tone?: 'brand' | 'ok' | 'warn' | 'bad'; sub?: ReactNode }) {
  return (
    <div className="border-l-2 border-rule-strong pl-3">
      <div className="label">{label}</div>
      <div className={clsx('cond mt-0.5 text-[26px] font-semibold leading-none tabular', {
        'text-mark': tone === 'brand', 'text-ok': tone === 'ok', 'text-warn': tone === 'warn', 'text-bad': tone === 'bad',
      })}>{value}</div>
      {sub && <div className="mt-1 text-[11px] text-ink-3">{sub}</div>}
    </div>
  )
}

/** "§ LABEL ───────── aside" */
export function SectionTitle({ children, aside, n }: { children: ReactNode; aside?: ReactNode; n?: string }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <h3 className="label ruled flex-1">
        {n && <span className="font-mono text-ink-3">§{n}</span>}
        {children}
      </h3>
      {aside}
    </div>
  )
}
