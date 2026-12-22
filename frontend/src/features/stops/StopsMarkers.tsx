import { useEffect } from 'react'
import clsx from 'clsx'
import { usePotential } from '../../store/potential'
import { useUi } from '../../store/ui'
import { useMap } from '../../map/MapProvider'
import { MapMarker } from '../../map/MapMarker'
import { fitPoints, flyToPoint } from '../../map/camera'
import { haversine } from '../../lib/geo'
import { metres, useSelectedStops } from './shared'

/**
 * New stops mode: the selected route's stops (numbered; corrected ones ringed in correction ink)
 * and the new stops found on it (amber N1, N2, ...). Results frame the map; picking a new stop flies to it.
 */
export function StopsMarkers() {
  const { map } = useMap()
  const active = useUi((s) => s.mode === 'stops')
  const selectedId = usePotential((s) => s.selectedId)
  const res = usePotential((s) => (s.selectedId ? s.results[s.selectedId] : undefined))
  const focused = usePotential((s) => s.focused)
  const focus = usePotential((s) => s.focus)
  const stops = useSelectedStops()
  const found = res?.status === 'done' ? res.data.potential_stops : []
  const at = res?.status === 'done' ? res.at : 0

  // Leaving the route (or the mode) drops the highlight.
  useEffect(() => { focus(null) }, [selectedId, active, focus])

  // New results: frame the route together with what was found.
  useEffect(() => {
    if (!map || !active || !stops.length || !at) return
    fitPoints(map, [...stops, ...found.map((p) => ({ lat: p.latitude, lon: p.longitude }))], { maxZoom: 14 })
  }, [map, at]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map || focused === null || !found[focused]) return
    flyToPoint(map, { lat: found[focused].latitude, lon: found[focused].longitude }, 16)
  }, [map, focused]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!active || !stops.length) return null
  return (
    <>
      {stops.map((s, i) => {
        const end = i === 0 || i === stops.length - 1
        return (
          <MapMarker key={`${selectedId}-${i}`} lat={s.lat} lon={s.lon} zIndex={2}>
            <span
              title={s.corrected ? `${s.name} · corrected, moved ${metres(haversine(s.from, s))}` : s.name}
              className={clsx(
                'flex size-[22px] items-center justify-center rounded-full border-2 font-mono text-[10px] font-semibold',
                end ? 'border-ink bg-ink text-paper' : 'border-ink bg-paper text-ink',
                s.corrected && 'ring-2 ring-mark ring-offset-1 ring-offset-paper',
              )}
            >
              {i}
            </span>
          </MapMarker>
        )
      })}
      {found.map((p, i) => (
        <MapMarker key={`n-${p.latitude},${p.longitude}`} lat={p.latitude} lon={p.longitude} zIndex={focused === i ? 6 : 4}>
          <button
            onClick={() => focus(focused === i ? null : i)}
            title={`${p.place_name ?? 'Unnamed place'} · new stop N${i + 1}`}
            aria-label={`New stop N${i + 1}${p.place_name ? `, ${p.place_name}` : ''}`}
            aria-pressed={focused === i}
            className={clsx(
              'flex h-[24px] min-w-[30px] items-center justify-center rounded-full border-2 px-1.5 font-mono text-[11px] font-semibold shadow-[0_0_0_3px_color-mix(in_oklab,var(--warn)_22%,transparent)] transition-transform',
              focused === i ? 'scale-125 border-warn bg-warn text-paper' : 'border-warn bg-paper text-warn hover:scale-110',
            )}
          >
            N{i + 1}
          </button>
        </MapMarker>
      ))}
    </>
  )
}
