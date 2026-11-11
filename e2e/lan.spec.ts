import { expect, test } from '@playwright/test'
import { press } from './helpers.js'

// The tablets load the app over http://<machine-ip>, which is not a secure context: no crypto.randomUUID,
// no navigator.storage (so no OPFS) and no navigator.locks. The app must still boot editable on IndexedDB.
test('boots editable over a plain-HTTP LAN address', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.metadata.lanHost, 'This machine has no non-loopback IPv4 address, so a LAN origin cannot be tested.')
  await page.goto('/')
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false)
  expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe('undefined')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/not allowing storage|Could not open your scene/)).toHaveCount(0)
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
})
