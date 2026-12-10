import { type Page } from '@playwright/test'
import { test, expect, fill, nodeIdOf, press, screenPointOf, settled } from './helpers.js'

type Box = { left: number; top: number; right: number; bottom: number }
const drawnBox = (page: Page) =>
  page.evaluate(() => (window as unknown as { __lightStudioE2E: { gizmoDrawnBox(): Box | null } }).__lightStudioE2E.gizmoDrawnBox())

// UX review m5: for an object high in the view the gizmo ran under the top bar and off the screen. It now keeps inside the free view.
test('the rotate gizmo of an object high in the view keeps below the top bar and on screen', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  const id = await nodeIdOf(page, 'Box 1')
  const bar = (await page.getByRole('banner').boundingBox())!
  const barBottom = bar.y + bar.height
  // Raise the box until its centre is close under the top bar (the room is 3 m high).
  let centre = await screenPointOf(page, id)
  for (const y of ['1.5', '2', '2.5', '3']) {
    await fill(page, 'Position Y', y)
    await expect.poll(async () => (await screenPointOf(page, id)).y).toBeLessThan(centre.y)
    centre = await screenPointOf(page, id)
    if (centre.y - barBottom < 150) break
  }
  expect(centre.y - barBottom, 'the box centre is close under the top bar').toBeLessThan(150)
  expect(centre.y, 'the box centre is below the top bar').toBeGreaterThan(barBottom)

  await press(page, 'Rotate')
  await settled(page)
  const view = page.viewportSize()!
  await expect.poll(async () => (await drawnBox(page))?.top ?? -1, { message: 'the rings end below the top bar' }).toBeGreaterThanOrEqual(barBottom)
  const box = (await drawnBox(page))!
  expect(box.left).toBeGreaterThanOrEqual(0)
  expect(box.right).toBeLessThanOrEqual(view.width)
})
