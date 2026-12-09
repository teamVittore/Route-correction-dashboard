import { expect, test } from '@playwright/test'
import { openApp } from './helpers'

const SHOTS = process.env.LEDGER_SHOTS

const CSV = [
  'route_id\troute_name\tstop_sequence\tlocation_id\tlocation_name\tcorrected_latitude\tcorrected_longitude',
  '199\tCHIRAYINKEEZHU MADATHARA\t0\t495\tCHIRAYINKEEZHU\t8.6688830\t76.7839200',
  '199\tCHIRAYINKEEZHU MADATHARA\t1\t502\tCHERUVALLIMUKKU\t8.6774530\t76.8005950',
].join('\r\n')

test('ledger: filter, preview a district and a route, upload corrections', async ({ page }) => {
  // One long flow (two previews with camera moves, then an upload); slow under software WebGL.
  test.setTimeout(120_000)
  await openApp(page)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('landing-ledger').click()
  const win = page.getByTestId('ledger-window')

  // Nothing chosen: no preview.
  await expect(page.getByTestId('ledger-preview')).toBeDisabled()
  await page.getByTestId('ledger-district').click()
  await page.getByRole('option', { name: /\(999\)/ }).click()
  await expect(page.getByTestId('ledger-preview')).toBeEnabled()
  if (SHOTS) {
    await page.getByTestId('ledger-route').click()
    await page.screenshot({ path: `${SHOTS}/1-list.png` })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('ledger-window')).toBeVisible()
  }

  // District only: every route of the district is plotted.
  await page.getByTestId('ledger-preview').click()
  await expect(win).toHaveAttribute('data-docked', 'true')
  await expect(win.getByText('Routes in this plot')).toBeVisible()
  if (SHOTS) { await page.waitForTimeout(2500); await page.screenshot({ path: `${SHOTS}/2-district.png` }) }

  // District + route: just that route.
  await page.getByTestId('ledger-back').click()
  await page.getByTestId('ledger-route').click()
  await page.getByRole('option').nth(1).click()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1b-route-picked.png` })
  await page.getByTestId('ledger-preview').click()
  await expect(win.getByText('Moved stops · largest shift first')).toBeVisible()
  await expect(win.getByText('Routes in this plot')).toHaveCount(0)

  // Before / after toggle: the legend follows what the map shows.
  const legend = page.getByTestId('ledger-legend')
  if (SHOTS) { await page.waitForTimeout(2500); await page.screenshot({ path: `${SHOTS}/4-compare.png` }) }
  await win.getByRole('radio', { name: 'Before' }).click()
  await expect(win.getByRole('radio', { name: 'Before' })).toHaveAttribute('aria-checked', 'true')
  await expect(legend.getByText('New stop')).toHaveCount(0)
  await expect(legend.getByText('Old stop')).toBeVisible()
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/5-before.png` }) }
  await page.keyboard.press('b')
  await expect(win.getByRole('radio', { name: 'After' })).toHaveAttribute('aria-checked', 'true')
  await expect(legend.getByText('Old stop')).toHaveCount(0)
  await expect(legend.getByText('New stop')).toBeVisible()
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/6-after.png` }) }
  await page.getByTestId('ledger-back').click()

  // Upload: the server's preview is shown, then saved.
  await page.route(/corrected-routes\/upload\/preview/, (r) => r.fulfill({ json: {
    counts: { update: 1, unchanged: 0, error: 1 },
    rows: [
      { row: 1, location_id: 495, corrected_latitude: 8.668883, corrected_longitude: 76.78392, location_name: 'CHIRAYINKEEZHU', district_id: 1, district_name: 'THIRUVANANTHAPURAM', latitude: 8.67, longitude: 76.79, stop_rows: 3, route_count: 3, shift_m: 640.2, action: 'update', error: null },
      { row: 2, location_id: 502, corrected_latitude: 8.677453, corrected_longitude: 76.800595, location_name: null, district_id: null, district_name: null, latitude: null, longitude: null, stop_rows: 0, route_count: 0, shift_m: null, action: 'error', error: 'location_id is not in route_stop_corrections' },
    ],
  } }))
  let saved: unknown = null
  await page.route(/corrected-routes\/upload$/, (r) => { saved = r.request().postDataJSON(); r.fulfill({ json: { locations_updated: 1, stop_rows_updated: 3, unchanged: 0, skipped: 1 } }) })
  await page.getByTestId('ledger-upload-input').setInputFiles({ name: 'corrected.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) })
  await expect(win.getByText('location_id is not in route_stop_corrections')).toBeVisible()
  await expect(win.getByText('THIRUVANANTHAPURAM').first()).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-upload.png` })
  await page.getByTestId('upload-save').click()
  await expect(win.getByText(/1 location updated across 3 route stops/)).toBeVisible()
  expect(saved).toEqual({ skip_errors: true, rows: [{ location_id: 495, corrected_latitude: 8.668883, corrected_longitude: 76.78392 }, { location_id: 502, corrected_latitude: 8.677453, corrected_longitude: 76.800595 }] })
})
