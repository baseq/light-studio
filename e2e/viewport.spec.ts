import { expect, test } from '@playwright/test'
import { distinctPixelColours } from './helpers.js'

test('draws something other than the background', async ({ page }) => {
  await page.goto('/')
  const canvas = page.locator('canvas')
  await expect(canvas).toBeVisible()
  await expect.poll(() => distinctPixelColours(page, canvas), { timeout: 20_000 }).toBeGreaterThan(8)
})

test('is the only canvas and fills the area between the header, toolbar and side panels', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas')).toHaveCount(1)
  const header = await page.locator('header').boundingBox()
  const vp = page.viewportSize()!
  // Wide layout: the canvas fills the centre between the 260 px hierarchy and 300 px inspector panels.
  await expect.poll(async () => (await page.locator('canvas').boundingBox())!.width).toBeGreaterThan(vp.width - 560 - 2)
  const box = await page.locator('canvas').boundingBox()
  expect(box!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1)
  expect(box!.width).toBeLessThanOrEqual(vp.width - 560 + 1)
  expect(box!.y + box!.height).toBeGreaterThan(vp.height - 2)
  await page.setViewportSize({ width: 700, height: 500 })
  await expect.poll(async () => (await page.locator('canvas').boundingBox())!.width).toBeGreaterThan(698)
})

test('survives a lost WebGL context', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas')).toBeVisible()
  await expect.poll(() => distinctPixelColours(page, page.locator('canvas')), { timeout: 20_000 }).toBeGreaterThan(8)
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!
    const w = window as unknown as { __lose: WEBGL_lose_context }
    w.__lose = gl.getExtension('WEBGL_lose_context')!
    w.__lose.loseContext()
  })
  await expect(page.getByText('Graphics paused')).toBeVisible()
  await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext())
  await expect(page.getByText('Graphics paused')).toBeHidden()
  await expect
    .poll(() => distinctPixelColours(page, page.locator('canvas')), { timeout: 20_000 })
    .toBeGreaterThan(8)
})
