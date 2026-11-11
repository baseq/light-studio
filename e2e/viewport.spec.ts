import { expect, test } from '@playwright/test'
import { deselect, distinctPixelColours, nodeIdOf, pixelColour, press, screenPointOf } from './helpers.js'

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

test('survives a lost WebGL context, keeping and redrawing the scene', async ({ page }) => {
  await page.goto('/?e2e')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await press(page, 'Add')
  await press(page, 'Box')
  const id = await nodeIdOf(page, 'Box 1')
  await deselect(page) // so the gizmo does not cover the box
  await expect(page.getByText('Nothing selected', { exact: true })).toBeVisible()
  const boxPoint = await screenPointOf(page, id)
  const canvasBox = (await page.locator('canvas').boundingBox())!
  const emptyPoint = { x: canvasBox.x + 30, y: canvasBox.y + 30 }
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) <= 6)
  // Wait for the box to be drawn: its pixel differs from an empty-background pixel.
  await expect.poll(async () => close(await pixelColour(page, boxPoint), await pixelColour(page, emptyPoint)), { timeout: 20_000 }).toBe(false)
  const before = await pixelColour(page, boxPoint)

  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!
    const w = window as unknown as { __lose: WEBGL_lose_context }
    w.__lose = gl.getExtension('WEBGL_lose_context')!
    w.__lose.loseContext()
  })
  await expect(page.getByText('Graphics paused')).toBeVisible()
  await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext())
  await expect(page.getByText('Graphics paused')).toBeHidden()

  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
  await expect.poll(async () => close(await pixelColour(page, boxPoint), before), { timeout: 20_000 }).toBe(true)
  expect(close(await pixelColour(page, emptyPoint), before)).toBe(false)
})
