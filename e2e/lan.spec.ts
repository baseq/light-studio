import { expect, test } from '@playwright/test'
import { activate, luminanceAtWorld, press } from './helpers.js'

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

// Bundled HDRIs come from the app's own origin and need no storage, so they work wherever the app does.
test('a bundled sky lights the ground over a plain-HTTP LAN address', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.metadata.lanHost, 'This machine has no non-loopback IPv4 address, so a LAN origin cannot be tested.')
  await page.goto('/?e2e')
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 })
  await press(page, 'Lit')
  await press(page, 'Environment')
  await activate(page, page.getByRole('radio', { name: 'Overcast sky', exact: true }))
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { hasEnvironment: boolean } } }).__lightStudioE2E.sceneEnvironment().hasEnvironment), { timeout: 20_000 }).toBe(true)
  const ground = await luminanceAtWorld(page, { x: 0, y: 0, z: 0 })
  test.skip(ground === null, 'float render targets are unavailable in this browser')
  const expected = (0.18 * 10000) / Math.PI // the sky's default illuminance, 10000 lux
  expect(Math.abs((ground as number) / expected - 1)).toBeLessThan(0.1)
})
