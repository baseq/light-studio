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
  await expect.poll(() => readStoredScene(page).catch(() => ''), { timeout: 15_000 }).toContain('Cylinder 1')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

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

test('precaches each decoder once: the copies the loaders use, not the hashed ones the build would emit', async ({ page }) => {
  const sw = await (await page.request.get('/sw.js')).text()
  for (const used of ['draco/draco_decoder.wasm', 'draco/draco_decoder.js', 'draco/draco_wasm_wrapper.js', 'basis/basis_transcoder.wasm', 'basis/basis_transcoder.js']) expect(sw).toContain(`"${used}"`)
  expect(sw).not.toMatch(/assets\/(draco_decoder|draco_wasm_wrapper|basis_transcoder)-/)
  for (const path of ['/draco/draco_decoder.wasm', '/basis/basis_transcoder.wasm']) expect((await page.request.get(path)).ok()).toBe(true)
})
