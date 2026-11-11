import { expect, test } from '@playwright/test'
import { press, readStoredScene } from './helpers.js'

test('loads and keeps work with the network off', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  // The worker must control the page before the network is cut, or a reload would still need the network.
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 })
  await press(page, 'Add')
  await press(page, 'Cylinder')
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 })
  expect(await readStoredScene(page)).toContain('Cylinder 1')

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('treeitem', { name: 'Cylinder 1', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('canvas')).toBeVisible()
  const box = (await page.locator('canvas').boundingBox())!
  expect(box.width).toBeGreaterThan(100)
  expect(box.height).toBeGreaterThan(100)
  // A live WebGL2 context: the app rendered its viewport, not just its shell.
  expect(await page.evaluate(() => !!document.querySelector('canvas')!.getContext('webgl2'))).toBe(true)
})

test('serves a valid manifest', async ({ page }) => {
  await page.goto('/')
  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  const m = await (await page.request.get(href!)).json()
  expect(m).toMatchObject({ name: 'Light Studio', short_name: 'Light Studio', display: 'standalone', start_url: '/', theme_color: '#111111', background_color: '#111111' })
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true)
  for (const icon of m.icons as { src: string }[]) expect((await page.request.get(icon.src)).ok()).toBe(true)
})
