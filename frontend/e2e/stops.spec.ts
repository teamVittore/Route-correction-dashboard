import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('new stops: own route list, network scan, route detail and export', async ({ page }) => {
  test.setTimeout(120_000)
  await openApp(page)

  // Back to the landing page, then in through the third option. No routes need loading first.
  await page.getByTestId('home-button').click()
  await expect(page.getByTestId('landing-stops')).toBeVisible()
  await page.getByTestId('landing-stops').click()
  await expect(page).toHaveURL(/\/new-stops$/)
  await expect(page).not.toHaveURL(/recalibrate/)
  await expect(page).toHaveTitle(/^New stops/)
  await expect(page.getByRole('complementary', { name: 'New stops' })).toBeVisible()
  await expect(page.getByRole('button', { name: /New stops/ })).toHaveAttribute('aria-current', 'page')

  // Only routes with corrected stops and 2+ trips are listed.
  await expect(page.getByText(/corrected stops and 2\+ completed trips/)).toBeVisible()
  await expect(page.locator('[data-testid^="route-"]').first()).toContainText(/stops corrected/)

  await page.getByTestId('scan-all').click()
  await expect(page.getByText('Network scan complete')).toBeVisible({ timeout: 60_000 })

  // Open a route the scan found new stops on.
  const withNew = page.locator('[data-testid^="route-"]', { hasText: / new/i }).first()
  await expect(withNew).toBeVisible()
  await withNew.click()
  await expect(page.getByTestId('stops-verdict')).toContainText(/new stops? found/i)
  await expect(page.getByRole('list', { name: 'Route line' })).toBeVisible()
  await expect(page.getByText(/^moved \d/).first()).toBeVisible()

  // Picking a new stop shows its details; it is also marked on the map.
  await page.getByTestId('potential-0').getByRole('button').first().click()
  await expect(page.getByRole('link', { name: /Open in Google Maps/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^New stop N1/ })).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Export \d+ stops? as CSV/ }).click()
  expect((await download).suggestedFilename()).toMatch(/^route_\d+_new_stops\.csv$/)

  // A refresh keeps the tool.
  await page.reload()
  await expect(page).toHaveURL(/\/new-stops$/)
})

test('new stops: Firebase GPS trails for one day or several, then scan with them', async ({ page }) => {
  test.setTimeout(90_000)
  await openApp(page)
  await page.getByRole('button', { name: /New stops/ }).click()
  await page.locator('[data-testid^="route-"]').first().click()

  await page.getByTestId('ns-tab-trails').click()
  const fb = page.getByTestId('firebase-trails')
  await expect(fb).toContainText('Firebase · GPS trails')

  // One day.
  await fb.getByRole('button', { name: 'Latest day' }).click()
  await page.getByTestId('show-trails').click()
  await expect(page.getByTestId('show-trails')).toHaveText(/On the map/)
  await expect(fb.locator('[data-testid^="trail-"]').first()).toBeVisible()
  const oneDay = await fb.locator('[data-testid^="trail-"]').count()
  expect(oneDay).toBeGreaterThanOrEqual(2)

  // Several days: more trails, grouped by day; one can be hidden and one highlighted.
  await fb.getByRole('button', { name: 'Last 3 days' }).click()
  await page.getByTestId('show-trails').click()
  await expect.poll(() => fb.locator('[data-testid^="trail-"]').count()).toBeGreaterThan(oneDay)
  await expect(page.getByTestId('ns-tab-trails')).toContainText(/\d/)
  const first = fb.locator('[data-testid^="trail-"]').filter({ hasNot: page.getByText('No GPS') }).first()
  await first.getByRole('button', { name: 'Hide this trail' }).click()
  await expect(first.getByRole('button', { name: 'Show this trail' })).toBeVisible()
  await first.getByRole('button', { name: 'Show this trail' }).click()
  await first.getByRole('button').first().click()
  await expect(first.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true')

  // Scan with exactly the shown trips.
  await page.getByTestId('scan-with-trails').click()
  await expect(page.getByTestId('stops-verdict')).toBeVisible({ timeout: 30_000 })
})

test('new stops: a route without trips shows a clear error', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: /New stops/ }).click()
  await page.getByTestId('connection-button').click()
  await page.getByLabel('Simulated scenario').selectOption('no-trips')
  await page.getByTestId('connect-done').click()
  await page.locator('[data-testid^="route-"]').first().click()
  await page.getByTestId('scan-route').click()
  await expect(page.getByRole('alert')).toContainText('No completed trips')
})
