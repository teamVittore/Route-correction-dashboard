import { useEffect } from 'react'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { KOLLAM, MapProvider, useMap } from './map/MapProvider'
import { MapScene } from './map/MapScene'
import { LedgerScene } from './map/LedgerScene'
import { useMapDrift } from './map/drift'
import { mapPadding, prefersReducedMotion } from './map/camera'
import { Landing } from './features/landing/Landing'
import { Ledger } from './features/ledger/Ledger'
import { TopBar } from './features/shell/TopBar'
import { CompareSwitch, MapControls, MapFrame, SheetFooter, Toaster } from './features/shell/MapChrome'
import { CommandPalette, ShortcutsDialog } from './features/shell/CommandPalette'
import { ConnectSheet } from './features/connect/ConnectSheet'
import { Welcome } from './features/fix/Welcome'
import { FixPanel } from './features/fix/FixPanel'
import { CorrectionCallout } from './features/fix/CorrectionCallout'
import { OrderPanel } from './features/order/OrderPanel'
import { OrderMarkers } from './features/order/OrderMarkers'
import { JobsPanel } from './features/jobs/JobsPanel'
import { useSession } from './store/session'
import { useData } from './store/data'
import { useUi } from './store/ui'
import { useFix } from './store/fix'
import { useLedger } from './store/ledger'

export default function App() {
  const theme = useSession((s) => s.theme)
  const mode = useUi((s) => s.mode)
  const screen = useUi((s) => s.screen)
  const hasData = useData((s) => !!s.original)
  const running = useFix((s) => s.phase === 'running')

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1b1720' : '#f8f1f3')
  }, [theme])

  // Warn before leaving while a run is in progress.
  useEffect(() => {
    if (!running) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [running])

  const showWelcome = !hasData && mode !== 'jobs'

  return (
    <MotionConfig reducedMotion="user">
      <MapProvider>
        <MapScene />
        <LedgerScene />
        <CameraDirector />
        <MapFrame ticks={screen === 'workspace'} />

        {screen === 'workspace' && (
          <>
            <CorrectionCallout />
            <OrderMarkers />
          </>
        )}

        <a href="#main-panel" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:bg-mark focus:px-3 focus:py-2 focus:text-paper">
          Skip to panel
        </a>
        <AnimatePresence>{screen === 'workspace' && <TopBar key="topbar" />}</AnimatePresence>
        <main id="main-panel">
          {/* Always mounted, so panels animate in when the workspace opens. */}
          <AnimatePresence initial={false}>
            {screen !== 'workspace' ? null : showWelcome ? (
              <Welcome key="welcome" />
            ) : mode === 'fix' ? (
              <FixPanel key="fix" />
            ) : mode === 'order' ? (
              <OrderPanel key="order" />
            ) : (
              <JobsPanel key="jobs" />
            )}
          </AnimatePresence>
          <AnimatePresence>
            {screen === 'landing' && <Landing key="landing" />}
            {screen === 'ledger' && <Ledger key="ledger" />}
          </AnimatePresence>
        </main>
        {screen === 'workspace' && <MapControls />}
        {screen === 'workspace' && <CompareSwitch />}
        <AnimatePresence>{screen === 'workspace' && <SheetFooter key="footer" />}</AnimatePresence>
        <Toaster />
        <ConnectSheet />
        <CommandPalette />
        <ShortcutsDialog />
      </MapProvider>
    </MotionConfig>
  )
}

/** Background drift on the landing and ledger screens; settles the camera when the workspace opens. */
function CameraDirector() {
  const { map } = useMap()
  const screen = useUi((s) => s.screen)
  const plotted = useLedger((s) => !!s.plotted)
  useMapDrift(screen === 'landing' || (screen === 'ledger' && !plotted))

  useEffect(() => {
    if (!map || screen !== 'workspace') return
    if (useData.getState().original) {
      useUi.getState().refit()
      return
    }
    // Glide from the drifting view to the working view, north-up and clear of the side panel.
    map.easeTo({ center: KOLLAM, zoom: 11.2, bearing: 0, padding: mapPadding(), duration: prefersReducedMotion() ? 0 : 1700, essential: true })
  }, [map, screen])

  useEffect(() => {
    if (screen !== 'ledger') useLedger.getState().plot(null)
  }, [screen])
  return null
}
