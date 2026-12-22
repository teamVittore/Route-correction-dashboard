import { useEffect } from 'react'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { KOLLAM, MapProvider, setGlobe, useMap } from './map/MapProvider'
import { MapScene } from './map/MapScene'
import { LedgerScene } from './map/LedgerScene'
import { useGlobeSpin, useMapDrift } from './map/drift'
import { isSoftwareGl, mapPadding, prefersReducedMotion, worldView } from './map/camera'
import { Landing } from './features/landing/Landing'
import { Ledger } from './features/ledger/Ledger'
import { BeforeAfter } from './features/beforeAfter/BeforeAfter'
import { TopBar } from './features/shell/TopBar'
import { CompareSwitch, MapControls, MapFrame, SheetFooter, Toaster } from './features/shell/MapChrome'
import { CommandPalette, ShortcutsDialog } from './features/shell/CommandPalette'
import { ConnectSheet } from './features/connect/ConnectSheet'
import { Welcome } from './features/fix/Welcome'
import { FixPanel } from './features/fix/FixPanel'
import { CorrectionCallout } from './features/fix/CorrectionCallout'
import { OrderPanel } from './features/order/OrderPanel'
import { OrderMarkers } from './features/order/OrderMarkers'
import { StopsPanel } from './features/stops/StopsPanel'
import { StopsMarkers } from './features/stops/StopsMarkers'
import { StopsScene } from './features/stops/StopsScene'
import { JobsPanel } from './features/jobs/JobsPanel'
import { useSession } from './store/session'
import { useData } from './store/data'
import { useUi } from './store/ui'
import { useFix } from './store/fix'
import { useLedger } from './store/ledger'
import { useBeforeAfter } from './store/beforeAfter'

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

  // New stops has its own route list, so it does not need routes loaded through Recalibrate.
  const showWelcome = !hasData && mode !== 'jobs' && mode !== 'stops'

  return (
    <MotionConfig reducedMotion="user">
      <MapProvider>
        <MapScene />
        <StopsScene />
        <LedgerScene />
        <CameraDirector />
        <MapFrame ticks={screen === 'workspace'} />

        {screen === 'workspace' && (
          <>
            <CorrectionCallout />
            <OrderMarkers />
            <StopsMarkers />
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
            ) : mode === 'stops' ? (
              <StopsPanel key="stops" />
            ) : (
              <JobsPanel key="jobs" />
            )}
          </AnimatePresence>
          <AnimatePresence>
            {screen === 'landing' && <Landing key="landing" />}
            {screen === 'ledger' && <Ledger key="ledger" />}
            {screen === 'beforeAfter' && <BeforeAfter key="before-after" />}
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

/**
 * Camera between screens: the landing shows the whole globe turning; the workspace and the
 * ledger fly down to Kollam (a long arc from the globe, a short glide otherwise).
 */
function CameraDirector() {
  const { map } = useMap()
  const screen = useUi((s) => s.screen)
  const plotted = useLedger((s) => !!s.plotted)
  const filePlotted = useBeforeAfter((s) => !!s.plotted)
  useGlobeSpin(screen === 'landing')
  useMapDrift((screen === 'ledger' && !plotted) || (screen === 'beforeAfter' && !filePlotted))

  // Globe on for the landing; off once a working view has landed (zoom 6+ is flat anyway).
  const { styleVersion } = useMap()
  useEffect(() => {
    if (!map || !styleVersion) return
    if (screen === 'landing') return setGlobe(map, true)
    const off = () => {
      if (useUi.getState().screen === 'landing' || map.getZoom() < 6) return
      if (JSON.stringify(map.getProjection()?.type) !== '"mercator"') setGlobe(map, false)
    }
    // This runs before the camera effect starts the flight down, so the map is usually still a
    // zoomed-out globe here: keep listening until a move ends at a working zoom.
    off()
    map.on('moveend', off)
    return () => { map.off('moveend', off) }
  }, [map, screen, styleVersion])

  useEffect(() => {
    if (!map) return
    // Without a GPU these long flights render at a few frames a second; cut straight to the view.
    const reduce = prefersReducedMotion() || isSoftwareGl()
    if (screen === 'landing') {
      const view = worldView(map.getZoom() > 5 ? KOLLAM[0] : map.getCenter().lng)
      const far = map.getZoom() > 5
      if (far) map.flyTo({ ...view, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: reduce ? 0 : 2600, curve: 1.6, essential: true })
      else map.easeTo({ ...view, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: reduce ? 0 : 2400, easing: (t) => 1 - Math.pow(1 - t, 3), essential: true })
      return
    }
    const fromGlobe = map.getZoom() < 6
    if (screen === 'ledger' || screen === 'beforeAfter') {
      if (fromGlobe) map.flyTo({ center: KOLLAM, zoom: 10.8, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: reduce ? 0 : 2800, curve: 1.6, essential: true })
      return
    }
    // Workspace
    if (useData.getState().original && !fromGlobe) {
      useUi.getState().refit()
      return
    }
    const to = { center: KOLLAM, zoom: 11.2, bearing: 0, padding: mapPadding(), essential: true }
    if (fromGlobe) {
      map.flyTo({ ...to, duration: reduce ? 0 : 2800, curve: 1.6 })
      if (useData.getState().original) map.once('moveend', () => useUi.getState().refit())
    } else {
      // Glide from the drifting view to the working view, north-up and clear of the side panel.
      map.easeTo({ ...to, duration: reduce ? 0 : 1700 })
    }
  }, [map, screen])

  useEffect(() => {
    if (screen !== 'ledger') useLedger.getState().plot(null)
    // The opened file stays in memory while you look elsewhere; only its plot is closed.
    if (screen !== 'beforeAfter') useBeforeAfter.getState().plot(null)
  }, [screen])
  return null
}
