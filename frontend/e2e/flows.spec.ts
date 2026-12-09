import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { loadRoutes, openApp, runFixToReview } from './helpers'

test('welcome screen is accessible', async ({ page }) => {
  await openApp(page)
  const results = await new AxeBuilder({ page }).exclude('.maplibregl-canvas').analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
})

test('rejects unusable route data with a clear message', async ({ page }) => {
  await openApp(page, { routeStopsCsv: 'route_id,name' + String.fromCharCode(10) + '1,foo' })
  await loadRoutes(page, { expectPanel: false })
  await expect(page.getByRole('alert')).toContainText('Missing columns: location_id, latitude, longitude')
})

test('fix stops: auto-continue run, review, export', async ({ page }) => {
  test.setTimeout(150_000) // full run + review + export in one flow
  await openApp(page)
  await loadRoutes(page)
  await expect(page.getByText('12 routes', { exact: false }).first()).toBeVisible()
  await runFixToReview(page)

  const panel = page.getByRole('complementary', { name: 'Review corrections' })
  await expect(panel.getByRole('heading', { name: '7 stops moved' })).toBeVisible()

  // Before/after: old paths of changed routes are drawn, and the switch hides them
  const beforeCount = () => page.evaluate(async () => {
    const src = (window as unknown as { __map: { getSource: (id: string) => { getData: () => Promise<GeoJSON.FeatureCollection> } } }).__map.getSource('routes-before')
    return (await src.getData()).features.length
  })
  const compare = page.getByRole('radiogroup', { name: 'Show routes before or after correction' })
  await expect(compare).toBeVisible()
  await expect.poll(beforeCount).toBeGreaterThan(0)
  await compare.getByRole('radio', { name: 'After' }).click()
  await expect.poll(beforeCount).toBe(0)
  await compare.getByRole('radio', { name: 'Both' }).click()
  await expect.poll(beforeCount).toBeGreaterThan(0)
  // one route per request: twelve calls were stitched together
  await expect(page.getByTestId('correction-callout')).toBeVisible()

  // keyboard review: accept the first, reject the second, undo the rejection
  await page.keyboard.press('a')
  await page.keyboard.press('r')
  await expect(panel.getByText('1 accepted · 1 rejected')).toBeVisible()
  await page.keyboard.press('z')
  await expect(panel.getByText('1 accepted · 0 rejected')).toBeVisible()

  await panel.getByRole('button', { name: 'Accept all pending' }).click()
  await expect(panel.getByText('Reviewed 7 of 7')).toBeVisible()

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()])
  expect(download.suggestedFilename()).toBe('test_kollam_all_routes_corrected.csv')
  const text = readFileSync(await download.path(), 'utf8')
  expect(text.split(/\r?\n/)[0]).toBe('route_id,route_name,stop_sequence,location_id,location_name,latitude,longitude')
  // KAVANAD (1611) was moved back near the coast road
  const kavanad = text.split(/\r?\n/).find((l) => l.includes(',1611,'))!
  expect(Number(kavanad.split(',').at(-1))).toBeLessThan(76.6)

  // jobs list has one job per request
  await page.getByRole('button', { name: /Jobs/ }).click()
  await expect(page.getByRole('button', { name: 'Download CSV' })).toHaveCount(12)
})

test('stop order: detects the swapped stops on route 3285', async ({ page }) => {
  await openApp(page)
  await loadRoutes(page)
  await page.getByRole('button', { name: /Stop order/ }).click()
  await page.getByTestId('route-3285').click()
  await page.getByTestId('validate-route').click()
  const verdict = page.getByTestId('order-verdict')
  await expect(verdict).toContainText('Sequence problem found')
  await expect(verdict).toContainText('KUNDARA')
  await expect(page.getByText('was 7')).toBeVisible()

  await page.getByRole('button', { name: 'Back to all routes' }).click()
  await page.getByTestId('route-3280').click()
  await page.getByTestId('validate-route').click()
  await expect(page.getByTestId('order-verdict')).toContainText('Order looks correct')
})

test('stop order: whole-network check', async ({ page }) => {
  await openApp(page)
  await loadRoutes(page)
  await page.getByRole('button', { name: /Stop order/ }).click()
  await page.getByTestId('check-all').click()
  await expect(page.getByText('Network check complete')).toBeVisible({ timeout: 45_000 })
  await expect(page.getByText('Out of order', { exact: true })).toHaveCount(3) // 2 badges + summary tile label
})

test('expired token shows a recoverable error', async ({ page }) => {
  await openApp(page)
  await loadRoutes(page)
  await page.getByTestId('connection-button').click()
  await page.getByLabel('Simulated scenario').selectOption('expired-token')
  await page.getByTestId('connect-done').click()
  await page.getByTestId('start-fix').click()
  const panel = page.getByRole('complementary', { name: 'Fix stops paused' })
  await expect(panel.getByRole('heading', { name: 'Your session token expired' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Open connection settings' })).toBeVisible()
})

test('stopping a run pauses it and it can be continued', async ({ page }) => {
  test.setTimeout(120_000)
  await openApp(page)
  await loadRoutes(page)
  await page.getByTestId('start-fix').click()
  // wait for the first partial run to land, then stop
  await expect(page.getByText('Call 1:')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('stop-run').click()
  const paused = page.getByRole('complementary', { name: 'Fix stops paused' })
  await expect(paused).toBeVisible()
  await paused.getByTestId('resume-run').click()
  await expect(page.getByRole('complementary', { name: 'Review corrections' })).toBeVisible({ timeout: 45_000 })
  await expect(page.getByRole('heading', { name: '7 stops moved' })).toBeVisible()
})

test('command palette jumps to a route', async ({ page }) => {
  await openApp(page)
  await loadRoutes(page)
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: /Search routes/ }).fill('kottarakkara')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('complementary', { name: 'Route 3285 stop order' })).toBeVisible()
})

test('review screen is accessible', async ({ page }) => {
  test.setTimeout(120_000)
  await openApp(page)
  await loadRoutes(page)
  await runFixToReview(page)
  const results = await new AxeBuilder({ page }).exclude('.maplibregl-canvas').analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
})

test('gateway timeouts (504) are retried and the run still completes', async ({ page }) => {
  test.setTimeout(150_000)
  await openApp(page)
  await page.getByTestId('connection-button').click()
  await page.getByLabel('Simulated scenario').selectOption('gateway-timeout')
  await page.getByTestId('connect-done').click()
  await loadRoutes(page)
  await page.getByTestId('start-fix').click()
  await expect(page.getByText('Server took too long').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('complementary', { name: 'Review corrections' })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('heading', { name: '7 stops moved' })).toBeVisible()
})

test('Gemini rate limits are waited out and the run still completes', async ({ page }) => {
  test.setTimeout(150_000)
  await openApp(page)
  await page.getByTestId('connection-button').click()
  await page.getByLabel('Simulated scenario').selectOption('rate-limited')
  await page.getByTestId('connect-done').click()
  await loadRoutes(page)
  await page.getByTestId('start-fix').click()
  const waitLine = page.locator('p').filter({ has: page.getByTestId('rate-wait') })
  await expect(waitLine).toContainText('Gemini rate limit reached (free tier: 5 requests/minute for gemini-3.6-flash). Retrying route', { timeout: 20_000 })
  await expect(page.getByRole('complementary', { name: 'Review corrections' })).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('heading', { name: '7 stops moved' })).toBeVisible()
})

test('routes already in route_stop_corrections are labelled and left out of bulk loads', async ({ page }) => {
  const { buildSampleCsv } = await import('../src/lib/mock/sampleData')
  const ids = [...new Set(buildSampleCsv().trim().split(/\r?\n/).slice(1).map((l) => Number(l.split(',')[0])))]
  const done = ids[0]
  await openApp(page, { updatedRoutes: [done] })
  let requested: string | null = 'unset'
  page.on('request', (r) => { if (r.url().includes('/route-stops?')) requested = new URL(r.url()).searchParams.get('route_ids') })

  await page.getByLabel('District').selectOption({ label: 'TEST KOLLAM' })
  const list = page.getByRole('list', { name: 'Routes in district' })
  await expect(list.getByTestId('route-updated')).toHaveCount(1)
  await expect(list.getByRole('listitem').filter({ has: page.getByTestId('route-updated') })).toContainText(String(done))

  // Status filter: only the updated route, then only the rest.
  const filter = page.getByTestId('db-status-filter')
  await filter.getByRole('radio', { name: /^Updated/ }).click()
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await filter.getByRole('radio', { name: /^Not updated/ }).click()
  await expect(list.getByRole('listitem')).toHaveCount(11)
  await expect(list.getByTestId('route-updated')).toHaveCount(0)
  await filter.getByRole('radio', { name: /^All/ }).click()
  await expect(list.getByRole('listitem')).toHaveCount(12)

  // Nothing ticked: every route except the updated one.
  await expect(page.getByTestId('db-load')).toContainText('Load 11 routes')
  // Bulk tick skips it too.
  await page.getByTestId('db-pick-all').click()
  await expect(page.getByText('11 of 12 picked')).toBeVisible()
  if (process.env.LEDGER_SHOTS) await page.getByTestId('db-picker').screenshot({ path: `${process.env.LEDGER_SHOTS}/picker.png` })
  const row = list.getByRole('listitem').filter({ has: page.getByTestId('route-updated') })
  await expect(row.getByRole('checkbox')).not.toBeChecked()
  // It can still be ticked by hand.
  await row.getByRole('checkbox').check()
  await expect(page.getByTestId('db-load')).toContainText('Load 12 routes')
  await row.getByRole('checkbox').uncheck()

  await page.getByTestId('db-load').click()
  await expect(page.getByRole('complementary', { name: 'Fix stops' })).toBeVisible()
  expect(requested?.split(',').map(Number).sort((a, b) => a - b)).toEqual(ids.filter((i) => i !== done).sort((a, b) => a - b))
})
