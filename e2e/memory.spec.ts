import { expect, test } from '@playwright/test'
import { cacheStats, importModel, press, rendererMemory } from './helpers.js'

const CUBE = 'e2e/fixtures/cube.glb'
const SIZE = '1.00 x 1.00 x 1.00 m'

// The one exception to the suite's 60 s test timeout. 50 import-and-delete rounds under software WebGL cannot fit in 60 s,
// and this spec runs alone, in the `memory` project after every other project has finished, so it starves nothing.
test.setTimeout(180_000)

test('adding and removing 50 models returns GPU memory to baseline', async ({ page }) => {
  await page.goto('/?e2e')
  await expect(page.getByText('Empty scene')).toBeVisible()
  const settled = async () => {
    let last = ''
    await expect
      .poll(async () => {
        const now = JSON.stringify(await rendererMemory(page))
        const stable = now === last
        last = now
        return stable
      })
      .toBe(true)
    return rendererMemory(page)
  }
  const empty = await settled()

  // One round first. The first time anything is selected the renderer creates one texture of its own; that is the only
  // thing the warm-up may change. A bug that keeps the latest model alive would show here instead of hiding in the baseline.
  await importModel(page, CUBE)
  await expect(page.getByLabel('Size', { exact: true })).toHaveText(SIZE)
  await press(page, 'Delete')
  await expect(page.getByRole('treeitem')).toHaveCount(0)
  const baseline = await settled()
  expect({ geometries: baseline.geometries - empty.geometries, textures: baseline.textures - empty.textures }).toEqual({ geometries: 0, textures: 1 })

  let peak = baseline.geometries
  for (let i = 0; i < 50; i++) {
    await importModel(page, CUBE)
    await expect(page.getByLabel('Size', { exact: true })).toHaveText(SIZE)
    if (i === 0) {
      await expect.poll(async () => (await rendererMemory(page)).geometries).toBeGreaterThan(baseline.geometries)
      peak = (await rendererMemory(page)).geometries
    }
    await press(page, 'Delete')
    await expect(page.getByRole('treeitem')).toHaveCount(0)
  }
  expect(peak).toBeGreaterThan(baseline.geometries)
  await expect.poll(() => rendererMemory(page)).toEqual(baseline)
  await expect.poll(() => cacheStats(page)).toEqual({ models: 0, references: 0 })
})
