import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motion, type Variants } from 'motion/react'
import { ArrowRight, Moon, ScanLine, Library, Sun } from 'lucide-react'
import { useMap } from '../../map/MapProvider'
import { useUi, type Screen } from '../../store/ui'
import { useSession } from '../../store/session'

const EASE = [0.22, 1, 0.36, 1] as const

/** Live centre of the drifting map, for the survey readout. */
function useMapCenter() {
  const { map } = useMap()
  const [c, setC] = useState<{ lat: number; lon: number; z: number } | null>(null)
  useEffect(() => {
    if (!map) return
    let raf = 0
    const read = () => {
      raf = 0
      const p = map.getCenter()
      setC({ lat: p.lat, lon: p.lng, z: map.getZoom() })
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(read) }
    read()
    map.on('move', schedule)
    return () => { map.off('move', schedule); cancelAnimationFrame(raf) }
  }, [map])
  return c
}

/**
 * Start screen: the map drifts behind a frosted wash, with two ways in.
 * The exit animation depends on where you go: into the workspace the content slides off to the
 * left (where the side panel arrives); into the ledger it settles back as the window rises.
 */
export function Landing() {
  const setScreen = useUi((s) => s.setScreen)
  const theme = useSession((s) => s.theme)
  const toggleTheme = useSession((s) => s.toggleTheme)
  const center = useMapCenter()
  const [leaving, setLeaving] = useState<Exclude<Screen, 'landing'> | null>(null)
  const first = useRef<HTMLButtonElement>(null)

  useEffect(() => { first.current?.focus({ preventScroll: true }) }, [])
  // Render once with the exit variant chosen, then switch screens so AnimatePresence uses it.
  useEffect(() => { if (leaving) setScreen(leaving) }, [leaving, setScreen])

  const toWorkspace = leaving === 'workspace'
  const content: Variants = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { staggerChildren: 0.07, delayChildren: 0.15 } },
    exit: toWorkspace
      ? { opacity: 0, x: -36, transition: { duration: 0.38, ease: EASE } }
      : { opacity: 0, scale: 0.985, filter: 'blur(4px)', transition: { duration: 0.32, ease: EASE } },
  }
  const item: Variants = {
    hidden: { opacity: 0, y: 14 },
    show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } },
  }

  return (
    <motion.div
      key="landing"
      className="fixed inset-0 z-40 flex flex-col"
      initial="hidden"
      animate="show"
      exit="exit"
      aria-label="Start"
    >
      {/* Wash over the map: strongest behind the text, clear on the right so the map shows through. */}
      <motion.div
        aria-hidden
        className="absolute inset-0"
        variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 1 } }, exit: { opacity: 0, transition: { duration: toWorkspace ? 0.7 : 0.4 } } }}
        style={{
          background:
            'linear-gradient(90deg, color-mix(in oklab, var(--paper) 86%, transparent) 0%, color-mix(in oklab, var(--paper) 55%, transparent) 46%, color-mix(in oklab, var(--paper) 8%, transparent) 100%),' +
            'radial-gradient(ellipse 120% 90% at 70% 50%, transparent 40%, color-mix(in oklab, var(--paper) 55%, transparent) 100%)',
        }}
      />

      <motion.div variants={content} className="relative flex min-h-0 flex-1 flex-col">
        {/* Masthead */}
        <motion.header variants={item} className="flex items-center gap-3 px-6 pt-5 sm:px-10 sm:pt-7">
          <img src={theme === 'dark' ? '/brand/xplor-wordmark-light.png' : '/brand/xplor-wordmark-dark.png'} alt="Xplor" className="h-[24px] w-auto" />
          <span className="h-5 w-px bg-rule-strong" aria-hidden />
          <span className="cond text-[14px] font-semibold uppercase tracking-[0.08em] text-ink-2">Route correction</span>
          <button
            onClick={toggleTheme}
            className="frost frost-quiet frost-hover ml-auto flex size-9 items-center justify-center rounded-[3px] text-ink-2 hover:text-ink"
            aria-label={theme === 'dark' ? 'Switch to paper theme' : 'Switch to night theme'}
            title={theme === 'dark' ? 'Paper theme' : 'Night theme'}
          >
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </motion.header>

        {/* Hero */}
        <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto px-6 py-8 sm:px-10">
          <div className="max-w-[720px]">
            <motion.p variants={item} className="label flex items-center gap-2">
              <span className="inline-block h-px w-6 bg-mark" aria-hidden />
              Survey sheet · Bus network
            </motion.p>
            <motion.h1 variants={item} className="cond mt-4 text-[clamp(38px,6.2vw,76px)] font-semibold leading-[0.98] tracking-[-0.015em] text-ink">
              Every stop,<br />
              <span className="text-mark">exactly</span> where<br className="sm:hidden" /> the bus stops.
            </motion.h1>
            <motion.p variants={item} className="mt-5 max-w-[520px] text-[15px] leading-relaxed text-ink-2">
              Find misplaced stops and out-of-order sequences across a district, proof each fix on the map,
              and keep a ledger of every route you have set straight.
            </motion.p>

            <motion.div variants={item} className="mt-9 grid max-w-[700px] gap-3 sm:grid-cols-2">
              <Choice
                ref={first}
                n="01"
                icon={<ScanLine className="size-5" />}
                title="Recalibrate routes"
                text="Load a district, let the scan flag misplaced stops, and check stop order against GPS trips."
                cta="Start correcting"
                onClick={() => setLeaving('workspace')}
                testId="landing-correct"
              />
              <Choice
                n="02"
                icon={<Library className="size-5" />}
                title="Correction ledger"
                text="Browse routes already corrected by district, and plot any of them before and after."
                cta="Open the ledger"
                onClick={() => setLeaving('ledger')}
                testId="landing-ledger"
              />
            </motion.div>
          </div>
        </div>

        {/* Survey readout */}
        <motion.footer variants={item} className="flex items-center gap-4 px-6 pb-5 font-mono text-[11px] text-ink-3 sm:px-10 sm:pb-6" aria-hidden>
          <span className="inline-block size-1.5 rounded-full bg-mark blink" />
          <span className="tabular">{center ? `${center.lat.toFixed(4)}°N  ${center.lon.toFixed(4)}°E` : '—'}</span>
          <span className="hidden tabular sm:inline">Z {center ? center.z.toFixed(2) : '—'}</span>
          <span className="ml-auto hidden sm:inline">KOLLAM · KERALA</span>
        </motion.footer>
      </motion.div>
    </motion.div>
  )
}

type ChoiceProps = { n: string; icon: ReactNode; title: string; text: string; cta: string; onClick: () => void; testId: string }

const Choice = ({ ref, n, icon, title, text, cta, onClick, testId }: ChoiceProps & { ref?: React.Ref<HTMLButtonElement> }) => (
  <motion.button
    ref={ref}
    onClick={onClick}
    data-testid={testId}
    whileHover={{ y: -3 }}
    whileTap={{ y: 0, scale: 0.99 }}
    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
    className="frost frost-hover group flex flex-col rounded-[4px] p-5 text-left"
  >
    <span className="flex items-center justify-between">
      <span className="flex size-10 items-center justify-center rounded-[3px] border border-rule-strong text-mark">{icon}</span>
      <span className="font-mono text-[11px] text-ink-3">{n}</span>
    </span>
    <span className="cond mt-5 text-[22px] font-semibold leading-tight text-ink">{title}</span>
    <span className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">{text}</span>
    <span className="mt-5 flex items-center gap-2 border-t border-rule pt-3 cond text-[13px] font-semibold uppercase tracking-[0.06em] text-ink">
      {cta}
      <ArrowRight className="size-4 text-mark transition-transform duration-300 group-hover:translate-x-1.5" aria-hidden />
    </span>
  </motion.button>
)
