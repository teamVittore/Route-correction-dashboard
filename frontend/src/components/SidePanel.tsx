import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { SmoothScroll } from './ui'

export const LAYOUT = { header: 52, headerMobile: 92, footer: 34, panel: 400 } as const

/** Docked paper panel on the left edge of the sheet (bottom sheet on small screens). */
export function SidePanel({
  title, eyebrow, actions, footer, children, panelKey, label, accent, tag,
}: {
  title: ReactNode
  eyebrow?: ReactNode
  icon?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  children: ReactNode
  panelKey: string
  label: string
  /** A tool's own colour: a band across the top and a tinted header. */
  accent?: 'warn'
  /** Short tool name shown in the band, e.g. "New stops". */
  tag?: ReactNode
}) {
  return (
    <motion.aside
      key={panelKey}
      aria-label={label}
      initial={{ opacity: 0, x: -24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -14 }}
      transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
      className="paper pointer-events-auto fixed z-20 flex flex-col overflow-hidden
        inset-x-0 bottom-0 h-[52vh] border-t border-rule-strong
        min-[900px]:inset-x-auto min-[900px]:left-0 min-[900px]:top-[52px] min-[900px]:bottom-[34px] min-[900px]:h-auto min-[900px]:w-[400px] min-[900px]:border-t-0 min-[900px]:border-r"
    >
      {accent && (
        <div className="flex h-7 shrink-0 items-center gap-2 bg-warn px-6 font-cond text-[11px] font-semibold uppercase tracking-[0.14em] text-paper">
          {tag}
        </div>
      )}
      <div className={accent ? 'flex items-start gap-3 bg-[color-mix(in_oklab,var(--warn)_9%,transparent)] px-6 pb-4 pt-4' : 'flex items-start gap-3 px-6 pb-4 pt-5'}>
        <div className="min-w-0 flex-1">
          {eyebrow && <div className="mb-1.5 font-mono text-[11px] text-ink-3">{eyebrow}</div>}
          <h2 className="cond text-[23px] font-semibold leading-[1.1] tracking-[-0.005em] text-ink">{title}</h2>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1 pt-0.5">{actions}</div>}
      </div>
      <div className={accent ? 'h-px bg-warn/60' : 'mx-6 h-px bg-rule-strong'} />
      <SmoothScroll className="min-h-0 flex-1" label={`${label} content`}>
        <div className="px-6 py-5">{children}</div>
      </SmoothScroll>
      {footer && <div className="border-t border-rule-strong px-6 py-4">{footer}</div>}
    </motion.aside>
  )
}

/** "01 Load — 02 Scan — 03 Review" with the current step in ink. */
export function StepRuler({ step }: { step: 1 | 2 | 3 }) {
  const steps = ['Load', 'Scan', 'Review']
  return (
    <span className="flex items-center gap-2">
      <span className="sr-only">Step {step} of 3: {steps[step - 1]}</span>
      {steps.map((s, i) => (
        <span key={s} className="flex items-center gap-2">
          {i > 0 && <span className="h-px w-4 bg-rule-strong" aria-hidden />}
          <span className={i + 1 === step ? 'text-ink' : i + 1 < step ? 'text-ink-3 line-through decoration-rule-strong' : 'text-ink-3'} aria-hidden>
            {String(i + 1).padStart(2, '0')} {s}
          </span>
        </span>
      ))}
    </span>
  )
}
