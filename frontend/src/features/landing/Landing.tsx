import { useEffect, useState, type ReactNode } from 'react'
import { motion, useMotionValue, useSpring, useTransform, type Variants } from 'motion/react'
import { Marker } from 'maplibre-gl'
import { ArrowRight, Compass, LogOut, MapPinPlus, Moon, ScanLine, Library, Sun } from 'lucide-react'
import { AUTH_DISABLED, useAuth } from '../../store/auth'
import { KOLLAM, useMap } from '../../map/MapProvider'
import { prefersReducedMotion } from '../../map/camera'
import { isTyping } from '../../lib/hooks'
import { useUi } from '../../store/ui'
import { useSession } from '../../store/session'
import { Kbd } from '../../components/ui'

const EASE = [0.22, 1, 0.36, 1] as const

/** Live centre of the turning globe, for the readout. */
function useMapCenter() {
  const { map } = useMap()
  const [c, setC] = useState<{ lat: number; lon: number } | null>(null)
  useEffect(() => {
    if (!map) return
    let raf = 0
    let last = 0
    const read = (t: number) => {
      raf = 0
      if (t - last < 120) return void (raf = requestAnimationFrame(read)) // ~8 updates a second is plenty
      last = t
      const p = map.getCenter()
      setC({ lat: p.lat, lon: p.lng })
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(read) }
    schedule()
    map.on('move', schedule)
    return () => { map.off('move', schedule); cancelAnimationFrame(raf) }
  }, [map])
  return c
}

/** A pulsing pin on Kollam that turns with the globe (hidden while it is on the far side). */
function useKollamPin() {
  const { map } = useMap()
  useEffect(() => {
    if (!map) return
    const el = document.createElement('div')
    el.className = 'globe-pin'
    el.innerHTML = '<span class="globe-pin-ring"></span><span class="globe-pin-dot"></span><span class="globe-pin-label">Kollam</span>'
    el.setAttribute('aria-hidden', 'true')
    const marker = new Marker({ element: el, opacityWhenCovered: '0' }).setLngLat(KOLLAM).addTo(map)
    return () => { marker.remove() }
  }, [map])
}

const fmt = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? pos : neg}`

/**
 * Start screen: the whole world on a slowly turning globe, a frosted glass panel in the centre
 * with three ways in. Choosing one flies the globe down to Kollam while the glass dissolves.
 */
export function Landing() {
  const setScreen = useUi((s) => s.setScreen)
  const theme = useSession((s) => s.theme)
  const toggleTheme = useSession((s) => s.toggleTheme)
  const signedInAs = useAuth((s) => s.email)
  const logout = useAuth((s) => s.logout)
  const center = useMapCenter()
  /** workspace = recalibrate (fix / order), stops = the New stops tool, ledger = the ledger. */
  const [leaving, setLeaving] = useState<'workspace' | 'stops' | 'ledger' | null>(null)
  useKollamPin()

  // Render once with the exit variant chosen, then switch screens so AnimatePresence uses it.
  useEffect(() => {
    if (!leaving) return
    const ui = useUi.getState()
    if (leaving === 'stops') ui.setMode('stops') // also opens the workspace
    else if (leaving === 'workspace' && ui.mode === 'stops') ui.setMode('fix')
    else setScreen(leaving)
  }, [leaving, setScreen])

  // 1 / 2 / 3 pick an option.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || useUi.getState().paletteOpen) return
      if (e.key === '1') setLeaving('workspace')
      if (e.key === '2') setLeaving('ledger')
      if (e.key === '3') setLeaving('stops')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const content: Variants = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { staggerChildren: 0.08, delayChildren: 0.35 } },
    exit: { opacity: 0, scale: 0.97, filter: 'blur(6px)', transition: { duration: 0.45, ease: EASE } },
  }
  const item: Variants = {
    hidden: { opacity: 0, y: 16 },
    show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: EASE } },
  }
  // Headline lines rise out of a mask, one after another.
  const line: Variants = {
    hidden: { y: '105%' },
    show: { y: '0%', transition: { duration: 0.9, ease: EASE } },
  }

  return (
    <motion.div
      key="landing"
      className="fixed inset-0 z-40 flex flex-col overflow-hidden"
      initial="hidden"
      animate="show"
      exit="exit"
      aria-label="Start"
    >
      {/* Vignette: keeps the edges calm so the globe glows in the middle. */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        variants={{ hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 1.4 } }, exit: { opacity: 0, transition: { duration: 0.8 } } }}
        style={{ background: 'radial-gradient(ellipse 80% 80% at 50% 50%, transparent 55%, color-mix(in oklab, var(--paper) 60%, transparent) 100%)' }}
      />

      <motion.div variants={content} className="relative flex min-h-0 flex-1 flex-col">
        {/* Masthead */}
        <motion.header variants={item} className="flex items-center gap-3 px-6 pt-5 sm:px-10 sm:pt-7">
          <img src={theme === 'dark' ? '/brand/xplor-wordmark-light.png' : '/brand/xplor-wordmark-dark.png'} alt="Xplor" className="h-[24px] w-auto" />
          <span className="h-5 w-px bg-rule-strong" aria-hidden />
          <span className="cond text-[14px] font-semibold uppercase tracking-[0.08em] text-ink-2">Route correction</span>
          {/* Before and after of a corrected file from the route correction tool (nothing saved). */}
          <button
            onClick={() => setScreen('beforeAfter')}
            className="frost frost-quiet frost-hover ml-auto flex size-9 items-center justify-center rounded-full text-ink-2 hover:text-mark"
            aria-label="Before and after: check a corrected file"
            title="Before and after: check a corrected file"
            data-testid="landing-before-after"
          >
            <Compass className="size-4" />
          </button>
          <button
            onClick={toggleTheme}
            className="frost frost-quiet frost-hover flex size-9 items-center justify-center rounded-full text-ink-2 hover:text-ink"
            aria-label={theme === 'dark' ? 'Switch to paper theme' : 'Switch to night theme'}
            title={theme === 'dark' ? 'Paper theme' : 'Night theme'}
          >
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
          {!AUTH_DISABLED && (
            <button
              onClick={logout}
              className="frost frost-quiet frost-hover flex size-9 items-center justify-center rounded-full text-ink-2 hover:text-ink"
              aria-label={signedInAs ? `Sign out ${signedInAs}` : 'Sign out'}
              title={signedInAs ? `Signed in as ${signedInAs}. Sign out` : 'Sign out'}
              data-testid="sign-out"
            >
              <LogOut className="size-4" />
            </button>
          )}
        </motion.header>

        {/* Centre: the glass panel */}
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-4 py-8 sm:px-8">
          <motion.section
            variants={{ hidden: { opacity: 0, scale: 0.96, y: 18 }, show: { opacity: 1, scale: 1, y: 0, transition: { duration: 1, ease: EASE, delay: 0.2 } } }}
            className="frost glass-panel relative w-full max-w-[820px] rounded-[16px] px-5 pb-5 pt-7 text-center sm:px-8 sm:pb-7 sm:pt-8"
          >
            <motion.p variants={item} className="label inline-flex items-center gap-2 rounded-full border border-rule px-3 py-1">
              <span className="inline-block size-1.5 rounded-full bg-mark blink" aria-hidden />
              Bus network · Kerala
            </motion.p>

            <h1 className="cond mx-auto mt-4 text-[clamp(30px,4.4vw,54px)] font-semibold leading-[0.98] tracking-[-0.02em] text-ink">
              <span className="block overflow-hidden pb-[0.06em]"><motion.span variants={line} className="block">Every stop, <span className="glass-ink">exactly</span></motion.span></span>
              <span className="block overflow-hidden pb-[0.06em]"><motion.span variants={line} className="block">where the bus stops.</motion.span></span>
            </h1>

            <motion.p variants={item} className="mx-auto mt-3 max-w-[520px] text-[14px] leading-relaxed text-ink-2">
              Find misplaced, out-of-order and unofficial stops across a district,
              and keep a ledger of every route you have set straight.
            </motion.p>

            <motion.div variants={item} className="mt-6 grid gap-2.5 text-left sm:grid-cols-3">
              <Choice
                n="1"
                icon={<ScanLine className="size-4" />}
                title="Recalibrate routes"
                text="Flag misplaced stops and check stop order against GPS trips."
                cta="Start"
                onClick={() => setLeaving('workspace')}
                testId="landing-correct"
              />
              <Choice
                n="2"
                icon={<Library className="size-4" />}
                title="Correction ledger"
                text="Browse corrections and plot any route before and after."
                cta="Open"
                onClick={() => setLeaving('ledger')}
                testId="landing-ledger"
              />
              <Choice
                n="3"
                icon={<MapPinPlus className="size-4" />}
                title="Find new stops"
                text="Find places buses stop that are not official stops."
                cta="Scan"
                onClick={() => setLeaving('stops')}
                testId="landing-stops"
              />
            </motion.div>
          </motion.section>
        </div>

        {/* Readout */}
        <motion.footer variants={item} className="grid grid-cols-2 items-center gap-4 px-6 pb-5 font-mono text-[11px] text-ink-3 sm:grid-cols-3 sm:px-10 sm:pb-6">
          <span className="tabular" aria-hidden>{center ? `${fmt(center.lat, 'N', 'S')}  ${fmt(center.lon, 'E', 'W')}` : '—'}</span>
          <span className="hidden items-center justify-center gap-1.5 sm:flex">Press <Kbd>1</Kbd><Kbd>2</Kbd><Kbd>3</Kbd></span>
          <span className="flex items-center justify-end gap-2" aria-hidden><span className="inline-block size-1.5 rounded-full bg-mark" />KOLLAM · KERALA</span>
        </motion.footer>
      </motion.div>
    </motion.div>
  )
}

type ChoiceProps = { n: string; icon: ReactNode; title: string; text: string; cta: string; onClick: () => void; testId: string }

/** Glass tile with a light that follows the pointer and a slight 3D tilt toward it. */
const Choice = ({ ref, n, icon, title, text, cta, onClick, testId }: ChoiceProps & { ref?: React.Ref<HTMLButtonElement> }) => {
  const px = useMotionValue(0.5)
  const py = useMotionValue(0.5)
  const spring = { stiffness: 260, damping: 26, mass: 0.6 }
  const rotateX = useSpring(useTransform(py, [0, 1], [3.5, -3.5]), spring)
  const rotateY = useSpring(useTransform(px, [0, 1], [-4.5, 4.5]), spring)
  const still = prefersReducedMotion()

  const onMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
    e.currentTarget.style.setProperty('--mx', `${x * 100}%`)
    e.currentTarget.style.setProperty('--my', `${y * 100}%`)
    if (!still) { px.set(x); py.set(y) }
  }
  const onLeave = () => { px.set(0.5); py.set(0.5) }

  return (
    <div style={{ perspective: 900 }}>
      <motion.button
        ref={ref}
        onClick={onClick}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        data-testid={testId}
        style={{ rotateX, rotateY, transformStyle: 'preserve-3d' }}
        whileTap={{ scale: 0.985 }}
        className="glass-tile group relative flex h-full w-full flex-col overflow-hidden rounded-[10px] p-3.5 text-left"
        aria-keyshortcuts={n}
      >
        <span className="glass-spot" aria-hidden />
        <span className="relative flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-rule-strong text-mark transition-colors duration-300 group-hover:border-mark group-hover:bg-mark group-hover:text-paper">{icon}</span>
          <span className="cond min-w-0 flex-1 text-[17px] font-semibold leading-tight text-ink">{title}</span>
          <Kbd>{n}</Kbd>
        </span>
        <span className="relative mb-3 mt-2 text-[12.5px] leading-snug text-ink-2">{text}</span>
        <span className="relative mt-auto flex items-center gap-1.5 cond text-[12px] font-semibold uppercase tracking-[0.06em] text-ink">
          {cta}
          <ArrowRight className="size-3.5 text-mark transition-transform duration-300 group-hover:translate-x-1" aria-hidden />
        </span>
      </motion.button>
    </div>
  )
}
