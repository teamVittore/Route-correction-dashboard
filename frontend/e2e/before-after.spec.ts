import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const SHOTS = process.env.BA_SHOTS
/** Server calls made while on this screen: must stay empty (the file is only read in the browser). */
let apiCalls: string[] = []

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap\.org/, (r) => r.abort())
  await page.addInitScript(() => {
    localStorage.setItem('rc-session-v3', JSON.stringify({ state: { baseUrl: '', mock: true, theme: 'light' }, version: 0 }))
  })
  apiCalls = []
  await page.route(/\/api\/route-correction\//, (r) => { apiCalls.push(r.request().url()); return r.abort() })
})

test.afterEach(() => { expect(apiCalls).toEqual([]) })

test('before and after: compass opens it, plots a corrected .xlsx, nothing is saved', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('landing-before-after').click()
  await expect(page).toHaveURL(/\/before-after$/)
  await expect(page).toHaveTitle(/^Before and after/)
  const win = page.getByTestId('ba-window')
  await expect(win.getByText("Open the tool's corrected file")).toBeVisible()

  await page.getByTestId('ba-input').setInputFiles(resolve(FIXTURES, 'corrected-sample.xlsx'))
  await expect(win.getByRole('heading', { name: 'corrected-sample.xlsx' })).toBeVisible()
  await expect(win.getByText('3 routes · 24 stops · 2 moved in 2 routes · 2 checked')).toBeVisible()
  // "Changed" is the default list: route 3290 has no moves.
  await expect(page.getByTestId('ba-plot-155')).toBeVisible()
  await expect(page.getByTestId('ba-plot-3290')).toHaveCount(0)
  await win.getByRole('radio', { name: /All/ }).click()
  await expect(page.getByTestId('ba-plot-3290')).toBeVisible()
  await page.getByTestId('ba-search').fill('kodung')
  await expect(page.getByTestId('ba-plot-3280')).toHaveCount(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ba-1-list.png` })

  // Plot one route: the window docks and lists the moved stop with what the tool matched.
  await page.getByTestId('ba-plot-155').click()
  await expect(win).toHaveAttribute('data-docked', 'true')
  const moved = page.getByTestId('ba-moved')
  await expect(moved.getByText('MUNAMBAM KAVALA', { exact: true })).toBeVisible()
  await expect(moved.getByText('→ Munambam Kavala')).toBeVisible()
  await expect(moved.getByText(/10\.17824, 76\.19032 → 10\.15960, 76\.21367/)).toBeVisible()
  await win.getByRole('radio', { name: 'Before' }).click()
  await expect(page.getByTestId('ba-legend')).toContainText('Old stop')
  await expect(page.getByTestId('ba-legend')).not.toContainText('New stop')
  await page.keyboard.press('b')
  await expect(win.getByRole('radio', { name: 'After' })).toHaveAttribute('aria-checked', 'true')
  await win.getByRole('radio', { name: 'Compare' }).click()
  await moved.getByText('MUNAMBAM KAVALA', { exact: true }).click()
  if (SHOTS) { await page.waitForTimeout(2500); await page.screenshot({ path: `${SHOTS}/ba-2-route.png` }) }

  // Back, then every changed route at once.
  await page.getByTestId('ba-back').click()
  await expect(win).toHaveAttribute('data-docked', 'false')
  await page.getByTestId('ba-search').fill('')
  await page.getByTestId('ba-plot-changed').click()
  await expect(win.getByRole('heading', { name: 'All changed routes' })).toBeVisible()
  await expect(win.getByText('Routes in this plot')).toBeVisible()
  if (SHOTS) { await page.waitForTimeout(2500); await page.screenshot({ path: `${SHOTS}/ba-3-all.png` }) }

  // Esc closes the plot, Esc again goes back to the start; the URL follows.
  await page.keyboard.press('Escape')
  await expect(win).toHaveAttribute('data-docked', 'false')
  // The address survives a refresh; the file is only in memory, so it is gone.
  await page.reload()
  await expect(page).toHaveURL(/\/before-after$/)
  await expect(page.getByTestId('ba-window').getByText("Open the tool's corrected file")).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/$/)
})

test('before and after: reads the CSV too, and explains a wrong file', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/before-after', { waitUntil: 'domcontentloaded' })
  const win = page.getByTestId('ba-window')

  await page.getByTestId('ba-input').setInputFiles({
    name: 'users.csv', mimeType: 'text/csv', buffer: Buffer.from('name,email\nA,a@x\n'),
  })
  await expect(win.getByRole('alert')).toContainText('Missing columns: route_id, location_id, latitude, longitude')

  await page.getByTestId('ba-input').setInputFiles(resolve(FIXTURES, 'corrected-sample.csv'))
  await expect(win.getByText('3 routes · 24 stops · 2 moved in 2 routes · 2 checked')).toBeVisible()
  await page.getByTestId('ba-plot-3280').click()
  await expect(page.getByTestId('ba-moved').getByText('→ Mundakkal')).toBeVisible()
})
