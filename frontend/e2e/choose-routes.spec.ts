import { expect, test } from '@playwright/test'
import { loadRoutes, openApp } from './helpers'

test('choose other routes returns to the loader without crashing', async ({ page }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openApp(page)
  await loadRoutes(page)
  await page.getByRole('button', { name: 'Choose other routes' }).click()
  await page.waitForTimeout(1500)
  expect(errors).toEqual([])
  await expect(page.getByTestId('home-button')).toBeVisible()
})
