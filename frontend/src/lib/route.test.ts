import { describe, expect, it } from 'vitest'
import { formatLocation, parseLocation } from './route'

describe('page addresses', () => {
  it('maps each page to a path and back', () => {
    for (const url of ['/', '/recalibrate', '/recalibrate/stop-order', '/recalibrate/jobs', '/ledger', '/ledger?district=7&route=199&plot=route:199', '/ledger?district=7&plot=district:7']) {
      const [path, q = ''] = url.split('?')
      expect(formatLocation(parseLocation(path, q ? `?${q}` : ''))).toBe(url)
    }
  })

  it('reads the screen, mode and ledger state', () => {
    expect(parseLocation('/recalibrate/stop-order')).toMatchObject({ screen: 'workspace', mode: 'order' })
    expect(parseLocation('/Ledger/', '?route=12&plot=district:3').ledger).toEqual({ district: 'all', route: 12, plot: { kind: 'district', id: 3 } })
  })

  it('falls back on unknown paths and bad parameters', () => {
    expect(parseLocation('/nope').screen).toBe('landing')
    expect(parseLocation('/recalibrate/zzz')).toMatchObject({ screen: 'workspace', mode: 'fix' })
    expect(parseLocation('/ledger', '?district=abc&route=-1&plot=bus:9').ledger).toEqual({ district: 'all', route: 'all', plot: null })
  })
})
