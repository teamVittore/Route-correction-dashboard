import { useRef } from 'react'
import { create } from 'zustand'
import { CsvValidationError, parseRoutesCsv, type Dataset } from '../lib/csv'

type DataState = {
  /** Routes loaded from the database (the "before" network). */
  original: Dataset | null
  /** The network with every correction so far applied (the "after" network). */
  corrected: Dataset | null
  loadError: { message: string; hint?: string } | null
  selectedRouteId: string | null
  loadText: (text: string, fileName: string) => boolean
  setCorrected: (d: Dataset | null) => void
  selectRoute: (id: string | null) => void
  clear: () => void
  clearError: () => void
}

export const useData = create<DataState>()((set) => ({
  original: null,
  corrected: null,
  loadError: null,
  selectedRouteId: null,
  loadText: (text, fileName) => {
    try {
      const ds = parseRoutesCsv(text, fileName)
      set({ original: ds, corrected: null, loadError: null, selectedRouteId: null })
      return true
    } catch (e) {
      const err = e instanceof CsvValidationError ? { message: e.message, hint: e.hint } : { message: 'The route data could not be read.' }
      set({ loadError: err })
      return false
    }
  },
  setCorrected: (corrected) => set({ corrected }),
  selectRoute: (selectedRouteId) => set({ selectedRouteId }),
  clear: () => set({ original: null, corrected: null, selectedRouteId: null, loadError: null }),
  clearError: () => set({ loadError: null }),
}))

/** Best available stop data: corrected where available, else original. */
export function currentDataset() {
  const s = useData.getState()
  return s.corrected ?? s.original
}

/**
 * The loaded routes, or the last ones loaded once they are cleared. Panels that assume data
 * use this, so "Choose other routes" does not crash them while they animate out.
 */
export function useLoadedOriginal(): Dataset {
  const ds = useData((s) => s.original)
  const last = useRef(ds)
  if (ds) last.current = ds
  return last.current!
}
