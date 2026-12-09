import { expect, type Page } from '@playwright/test'
import { buildSampleCsv } from '../src/lib/mock/sampleData'

export const TEST_DISTRICT = { id: 999, name: 'TEST KOLLAM' }

/**
 * Opens the app against stubbed database endpoints (12 Kollam routes with planted errors) and the
 * in-browser simulator for /fix-stops and /route-order, so tests never touch real servers.
 * Basemap tiles are blocked; the app falls back to a plain background.
 */
export async function openApp(
  page: Page,
  { tiles = false, routeStopsCsv, updatedRoutes = [] }: { tiles?: boolean; routeStopsCsv?: string; updatedRoutes?: number[] } = {},
) {
  if (!tiles) await page.route(/openfreemap\.org/, (r) => r.abort())
  await page.addInitScript(() => {
    localStorage.setItem('rc-session-v3', JSON.stringify({ state: { baseUrl: '', mock: true, theme: 'light' }, version: 0 }))
  })
  const csv = routeStopsCsv ?? buildSampleCsv()
  await page.route(/\/api\/route-correction\/districts/, (r) => r.fulfill({ json: [TEST_DISTRICT] }))
  await page.route(/\/api\/route-correction\/routes\?/, (r) => {
    const counts = new Map<string, { name: string; n: number }>()
    for (const line of buildSampleCsv().trim().split(/\r?\n/).slice(1)) {
      const [id, name] = line.split(',')
      const c = counts.get(id) ?? { name, n: 0 }
      c.n++
      counts.set(id, c)
    }
    r.fulfill({ json: [...counts].map(([id, c]) => ({ route_id: Number(id), route_name: c.name, stop_count: c.n })) })
  })
  // route_stop_corrections: which routes already have corrected stops.
  await page.route(/\/api\/route-correction\/corrected-routes\/summary/, (r) => r.fulfill({
    json: updatedRoutes.map((id) => ({ district_id: TEST_DISTRICT.id, district_name: TEST_DISTRICT.name, route_id: id, route_name: '', stop_count: 10, corrected_count: 2 })),
  }))
  await page.route(/\/api\/route-correction\/route-stops\?/, (r) => r.fulfill({ body: csv, contentType: 'text/csv' }))
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  // The app opens on the landing screen; go into the workspace.
  await page.getByTestId('landing-correct').click()
  await expect(page.getByRole('heading', { name: /Clean up bus routes/i })).toBeVisible()
}

/** Pick the test district and load all of its routes. */
export async function loadRoutes(page: Page, { expectPanel = true } = {}) {
  await page.getByLabel('District').selectOption({ label: TEST_DISTRICT.name })
  await expect(page.getByTestId('db-load')).toContainText('12 routes')
  await page.getByTestId('db-load').click()
  if (expectPanel) await expect(page.getByRole('complementary', { name: 'Fix stops' })).toBeVisible()
}

export async function runFixToReview(page: Page) {
  await page.getByTestId('start-fix').click()
  await expect(page.getByRole('complementary', { name: 'Fix stops progress' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Review corrections' })).toBeVisible({ timeout: 45_000 })
}
