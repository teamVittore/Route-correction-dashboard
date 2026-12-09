import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

test('each page has its own address that survives a refresh, and Back / Forward work', async ({ page }) => {
  test.setTimeout(120_000)
  await openApp(page) // lands, then clicks into the workspace
  await expect(page).toHaveURL(/\/recalibrate$/)
  await expect(page).toHaveTitle(/Recalibrate routes/)

  // Refresh stays in the workspace.
  await page.reload()
  await expect(page.getByRole('heading', { name: /Clean up bus routes/i })).toBeVisible()
  await expect(page.getByTestId('landing-correct')).toHaveCount(0)

  // Back goes to the landing page, Forward returns.
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('landing-correct')).toBeVisible()
  await page.goForward()
  await expect(page).toHaveURL(/\/recalibrate$/)
  await expect(page.getByRole('heading', { name: /Clean up bus routes/i })).toBeVisible()

  // A ledger link with a plotted route opens straight on that plot, also after a refresh.
  await page.goto('/ledger?district=999&route=3281&plot=route:3281')
  const win = page.getByTestId('ledger-window')
  await expect(win).toHaveAttribute('data-docked', 'true')
  await expect(win.getByText('Moved stops · largest shift first')).toBeVisible()
  await page.reload()
  await expect(win).toHaveAttribute('data-docked', 'true')

  // Closing the plot keeps the filters in the address; Back re-opens the plot.
  await page.getByTestId('ledger-back').click()
  await expect(page).toHaveURL(/\/ledger\?district=999&route=3281$/)
  await expect(win).toHaveAttribute('data-docked', 'false')
  await page.goBack()
  await expect(page).toHaveURL(/plot=route:3281/)
  await expect(win).toHaveAttribute('data-docked', 'true')

  // Unknown paths fall back to the landing page.
  await page.goto('/does-not-exist')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('landing-ledger')).toBeVisible()
})
