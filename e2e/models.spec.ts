import { readFileSync } from 'node:fs'
import { type BrowserContext, type Page } from '@playwright/test'
import { test, expect, activate, deselect, fill, importModel, nodeIdOf, pixelColour, press, readStoredScene, redPixelNear, removeStoredAssets, screenPointAtWorld, screenPointOf, settled, storedAssetIds, storedNodes, tapAt, tapNode, tapUntilOpened, savedToStorage } from './helpers.js'

const CUBE = 'e2e/fixtures/cube.glb'
const DRACO = 'e2e/fixtures/cube-draco.glb'
const MESHOPT = 'e2e/fixtures/cube-meshopt.glb'
const KTX2 = 'e2e/fixtures/cube-ktx2.glb'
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

/** Loads the app, lets the service worker take control, then cuts the network. */
async function goOffline(page: Page, context: BrowserContext): Promise<void> {
  await page.goto('/?e2e')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  await context.setOffline(true)
}

test('a Meshopt-compressed model loads offline', async ({ page, context }) => {
  expect(readFileSync(MESHOPT).includes('EXT_meshopt_compression')).toBe(true)
  await goOffline(page, context)
  await importModel(page, MESHOPT)
  await expect(page.getByRole('treeitem', { name: 'cube-meshopt', exact: true })).toBeVisible()
  // The size is known only once the decoder has decoded the (quantized) mesh.
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await expect.poll(() => isDrawn(page, 'cube-meshopt'), { timeout: 20_000 }).toBe(true)
})

test('a model with a KTX2 (Basis Universal) texture loads offline and shows the texture', async ({ page, context }) => {
  expect(readFileSync(KTX2).includes('KHR_texture_basisu')).toBe(true)
  await goOffline(page, context)
  // The transcoder is served from the app's origin by the service worker.
  const served = await page.evaluate(async () => Promise.all(['/basis/basis_transcoder.js', '/basis/basis_transcoder.wasm'].map(async (u) => (await fetch(u)).ok)))
  expect(served).toEqual([true, true])
  await importModel(page, KTX2)
  await expect(page.getByRole('treeitem', { name: 'cube-ktx2', exact: true })).toBeVisible()
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await saved(page, 'cube-ktx2')
  await deselect(page)
  // The cube's material is white; only the transcoded texture makes it red. The front right edge, half way up, is clear of labels.
  await savedToStorage(page)
  const position = (await storedNodes(page)).find((n) => n.name === 'cube-ktx2')!.transform.position
  const edge = { x: position.x + 0.5, y: position.y, z: position.z + 0.5 }
  await expect.poll(async () => redPixelNear(page, await screenPointAtWorld(page, edge)), { timeout: 20_000 }).toBe(true)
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
  const [assetId] = await storedAssetIds(page)
  await removeStoredAssets(page)

  await page.reload()
  const row = page.getByRole('treeitem', { name: 'cube', exact: true })
  await expect(row).toBeVisible()
  await expect(row.getByLabel('Missing file')).toBeVisible()

  await activate(page, row)
  await fill(page, 'Position X', '2')
  await expect.poll(async () => (await storedNodes(page)).find((n) => n.name === 'cube')?.transform.position.x).toBe(2)
  await page.reload()
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true }).getByLabel('Missing file')).toBeVisible()
  await savedToStorage(page)
  const stored = await storedNodes(page)
  expect(stored.find((n) => n.name === 'cube')?.transform.position.x).toBe(2)
  const scene = JSON.parse(await readStoredScene(page)) as { nodes: Record<string, { name: string; assetId: string }>; assets: Record<string, { id: string }> }
  const node = Object.values(scene.nodes).find((n) => n.name === 'cube')
  expect(node?.assetId).toBe(assetId)
  expect(scene.assets[assetId!]).toMatchObject({ id: assetId, kind: 'model' })
})

/** Auto's exposure for the view as it is (Lit view), read from the Exposure field. */
async function autoEv(page: Page): Promise<number> {
  await settled(page)
  const panel = page.getByRole('region', { name: 'Environment panel' })
  const button = page.getByRole('button', { name: 'Environment', exact: true })
  if ((await button.getAttribute('aria-expanded')) !== 'true') await tapUntilOpened(page, button, panel)
  const field = page.getByLabel('Viewer exposure value', { exact: true })
  await fill(page, 'Viewer exposure value', '20.8')
  await press(page, 'Auto')
  await expect(field).not.toHaveValue('20.8')
  const ev = Number(await field.inputValue())
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  return ev
}

test('in Lit view the missing-file placeholder is clearly red whatever the exposure, and Auto does not meter it', async ({ page }) => {
  await page.goto('/?e2e')
  await importModel(page, CUBE)
  await press(page, 'Add')
  await press(page, 'Sun')
  await saved(page, 'Sun 1')
  await saved(page, 'cube')
  await removeStoredAssets(page)
  await page.reload()
  const row = page.getByRole('treeitem', { name: 'cube', exact: true })
  await expect(row.getByLabel('Missing file')).toBeVisible()
  // A scene with a light opens in Lit view, at the exposure the sun gave it (about EV 15, where a tone-mapped red would be black).
  await expect(page.getByRole('button', { name: 'Lit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await deselect(page)
  // The box's front right edge, half way up: no label, gizmo or grid line is there.
  await savedToStorage(page)
  const position = (await storedNodes(page)).find((n) => n.name === 'cube')!.transform.position
  const edge = { x: position.x + 0.5, y: position.y, z: position.z + 0.5 }
  await expect.poll(async () => redPixelNear(page, await screenPointAtWorld(page, edge)), { timeout: 20_000 }).toBe(true)

  const withPlaceholder = await autoEv(page)
  await activate(page, row)
  await press(page, 'Delete')
  await expect(row).toHaveCount(0)
  await deselect(page)
  const without = await autoEv(page)
  expect(Math.abs(withPlaceholder - without)).toBeLessThan(0.01)
})
