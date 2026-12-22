import clsx from 'clsx'
import { motion } from 'motion/react'
import { Moon, Search, Sun } from 'lucide-react'
import { useUi, type Mode } from '../../store/ui'
import { isConnected, useSession } from '../../store/session'
import { useFix } from '../../store/fix'
import { Kbd } from '../../components/ui'

const MODES: { value: Mode; label: string; n: string }[] = [
  { value: 'fix', label: 'Fix stops', n: 'A' },
  { value: 'order', label: 'Stop order', n: 'B' },
  { value: 'stops', label: 'New stops', n: 'C' },
  { value: 'jobs', label: 'Jobs', n: 'D' },
]

/** Sheet header: title block, tool tabs, connection and theme. */
export function TopBar() {
  const mode = useUi((s) => s.mode)
  const setMode = useUi((s) => s.setMode)
  const setScreen = useUi((s) => s.setScreen)
  const setPalette = useUi((s) => s.setPalette)
  const theme = useSession((s) => s.theme)
  const toggleTheme = useSession((s) => s.toggleTheme)
  const session = useSession()
  const running = useFix((s) => s.phase === 'running')
  const connected = isConnected(session)
  const status = session.mock ? 'Simulated fixes' : connected ? 'Live fixes' : 'Connect'

  return (
    <motion.header
      initial={{ y: '-100%' }}
      animate={{ y: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.12 } }}
      exit={{ y: '-100%', transition: { duration: 0.3, ease: [0.4, 0, 1, 1] } }}
      className="paper fixed inset-x-0 top-0 z-30 flex flex-wrap items-stretch border-b border-rule-strong min-[900px]:h-[52px] min-[900px]:flex-nowrap"
    >
      {/* Title block: also the way back to the start screen */}
      <button
        onClick={() => setScreen('landing')}
        className="flex h-[52px] items-center gap-3 px-5 text-left hover:bg-mark-soft min-[900px]:w-[400px] min-[900px]:border-r min-[900px]:border-rule-strong"
        title="Back to start"
        data-testid="home-button"
      >
        <img src={theme === 'dark' ? '/brand/xplor-wordmark-light.png' : '/brand/xplor-wordmark-dark.png'} alt="Xplor — back to start" className="h-[22px] w-auto" />
        <span className="h-5 w-px bg-rule-strong" aria-hidden />
        <span className="cond text-[15px] font-semibold uppercase tracking-[0.06em] text-ink">Route correction</span>
      </button>

      {/* Right cluster (first on mobile row 1) */}
      <div className="ml-auto flex h-[52px] items-center gap-1 px-3 min-[900px]:order-last">
        <button
          onClick={() => setPalette(true)}
          className="hidden h-8 items-center gap-2 rounded-[2px] border border-rule-strong px-2.5 text-[13px] text-ink-2 hover:border-ink hover:text-ink lg:flex"
          title="Search routes, stops and actions"
        >
          <Search className="size-3.5" aria-hidden />
          <span>Search</span>
          <Kbd>Ctrl K</Kbd>
        </button>
        <button
          onClick={() => session.set({ connectOpen: true })}
          className="flex h-8 items-center gap-2 rounded-[2px] px-2.5 font-mono text-[12px] text-ink-2 hover:bg-mark-soft hover:text-ink"
          title="Connection settings"
          data-testid="connection-button"
        >
          <span className={clsx('size-2', session.mock ? 'bg-mark' : connected ? 'bg-ok' : 'bg-warn')} aria-hidden />
          <span>{status}</span>
        </button>
        <button
          onClick={toggleTheme}
          className="flex size-8 items-center justify-center rounded-[2px] text-ink-2 hover:bg-mark-soft hover:text-ink"
          aria-label={theme === 'dark' ? 'Switch to paper theme' : 'Switch to night theme'}
          title={theme === 'dark' ? 'Paper theme' : 'Night theme'}
        >
          {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </button>
      </div>

      {/* Tool tabs */}
      <nav aria-label="Tools" className="flex h-10 w-full items-stretch border-t border-rule min-[900px]:h-auto min-[900px]:w-auto min-[900px]:border-t-0 min-[900px]:pl-2">
        {MODES.map((m) => {
          const active = mode === m.value
          return (
            <button
              key={m.value}
              onClick={() => setMode(m.value)}
              aria-current={active ? 'page' : undefined}
              className={clsx(
                'relative flex flex-1 items-center justify-center gap-2 px-4 cond text-[14px] font-semibold transition-colors min-[900px]:flex-none',
                active ? 'text-ink' : 'text-ink-3 hover:text-ink',
              )}
            >
              <span className="font-mono text-[10px] font-normal text-ink-3" aria-hidden>{m.n}</span>
              {m.label}
              {m.value === 'fix' && running && !active && <span className="blink size-1.5 bg-mark" aria-label="running" />}
              {active && <span className={clsx('absolute inset-x-3 bottom-0 h-[3px]', m.value === 'stops' ? 'bg-warn' : 'bg-mark')} aria-hidden />}
            </button>
          )
        })}
      </nav>
    </motion.header>
  )
}
