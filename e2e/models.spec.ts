import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { cacheStats, fill, importModel, nodeIdOf, pixelColour, press, readStoredScene, removeStoredAssets, rendererMemory, screenPointOf, storedAssetIds, storedNodes, tapAt, tapNode } from './helpers.js'

const CUBE = 'e2e/fixtures/cube.glb'
const DRACO = 'e2e/fixtures/cube-draco.glb'
const BROKEN = 'e2e/fixtures/broken.glb'

const sameColour = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 4)

/** True once the pixel at the node's origin differs from an empty corner of the canvas: the model is drawn there. */
async function isDrawn(page: Page, name: string): Promise<boolean> {
  const b = (await page.locator('canvas').boundingBox())!
  const empty = await pixelColour(page, { x: b.x + 30, y: b.y + 30 })
  const at = await pixelColour(page, await screenPointOf(page, await nodeIdOf(page, name)))
  return !sameColour(at, empty)
}

const saved = (page: Page, name: string) => expect.poll(async () => (await storedNodes(page)).some((n) => n.name === name), { timeout: 15_000 }).toBe(true)

test('import, see, select, save and reload a model', async ({ page }) => {
  await page.goto('/?e2e')
  await importModel(page, CUBE)
  const row = page.getByRole('treeitem', { name: 'cube', exact: true })
  await expect(row).toBeVisible()
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await expect.poll(() => isDrawn(page, 'cube'), { timeout: 20_000 }).toBe(true)

  // A tap on the model selects it.
  const id = await nodeIdOf(page, 'cube')
  const b = (await page.locator('canvas').boundingBox())!
  await tapAt(page, { x: b.x + 30, y: b.y + 30 })
  await expect(row).toHaveAttribute('aria-selected', 'false')
  await tapNode(page, id)
  await expect(row).toHaveAttribute('aria-selected', 'true')

  await saved(page, 'cube')
  expect(await storedAssetIds(page)).toHaveLength(1)
  await page.reload()
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true })).toBeVisible()
  await expect.poll(() => isDrawn(page, 'cube'), { timeout: 20_000 }).toBe(true)
})

test('a Draco-compressed model loads offline', async ({ page, context }) => {
  expect(readFileSync(DRACO).includes('KHR_draco_mesh_compression')).toBe(true)
  await page.goto('/?e2e')
  await page.evaluate(() => navigator.serviceWorker.ready)
  // The worker must control the page before the network is cut.
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  await context.setOffline(true)
  await importModel(page, DRACO)
  await expect(page.getByRole('treeitem', { name: 'cube-draco', exact: true })).toBeVisible()
  // The size is known only once the decoder (served from /draco/ by the service worker) has decoded the mesh.
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await expect.poll(() => isDrawn(page, 'cube-draco'), { timeout: 20_000 }).toBe(true)
})

test('a broken file shows a message and adds nothing', async ({ page }) => {
  await page.goto('/?e2e')
  await expect(page.getByText('Empty scene')).toBeVisible()
  await importModel(page, BROKEN)
  await expect(page.getByRole('alert')).toHaveText('That file could not be read as a 3D model.')
  await expect(page.getByRole('treeitem')).toHaveCount(0)
  expect(await storedAssetIds(page)).toEqual([])
})

test('a scene whose model file is missing opens with a placeholder', async ({ page }) => {
  await page.goto('/?e2e')
  await importModel(page, CUBE)
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true })).toBeVisible()
  await saved(page, 'cube')
  await expect.poll(async () => (await storedAssetIds(page)).length).toBe(1)
  await removeStoredAssets(page)

  await page.reload()
  const row = page.getByRole('treeitem', { name: 'cube', exact: true })
  await expect(row).toBeVisible()
  await expect(row.getByLabel('Missing file')).toBeVisible()

  await row.click()
  await fill(page, 'Position X', '2')
  await expect.poll(async () => (await storedNodes(page)).find((n) => n.name === 'cube')?.transform.position.x).toBe(2)
  await page.reload()
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true }).getByLabel('Missing file')).toBeVisible()
  const stored = await storedNodes(page)
  expect(stored.find((n) => n.name === 'cube')?.transform.position.x).toBe(2)
  expect(JSON.parse(await readStoredScene(page)).assets).not.toEqual({})
})

test('adding and removing 50 models returns GPU memory to baseline', async ({ page }) => {
  test.setTimeout(240_000) // 50 import-and-delete rounds under software WebGL on a high-DPR tablet profile
  // A small canvas keeps the 50 rounds cheap under software WebGL; the memory counts do not depend on size.
  await page.setViewportSize({ width: 1030, height: 260 })
  await page.goto('/?e2e')
  await expect(page.getByText('Empty scene')).toBeVisible()
  // One import and delete first: the renderer creates a few resources of its own the first time anything is selected
  // (one texture), and those are not the models'. Then wait for the counts to stop moving and take the baseline.
  await importModel(page, CUBE)
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await press(page, 'Delete')
  await expect(page.getByRole('treeitem')).toHaveCount(0)
  let last = ''
  await expect
    .poll(async () => {
      const now = JSON.stringify(await rendererMemory(page))
      const stable = now === last
      last = now
      return stable
    })
    .toBe(true)
  const baseline = await rendererMemory(page)
  let peak = baseline.geometries
  for (let i = 0; i < 50; i++) {
    await importModel(page, CUBE)
    await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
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
