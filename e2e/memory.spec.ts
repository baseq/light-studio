import { expect, test } from '@playwright/test'
import { activate, cacheStats, environmentStats, importModel, press, rendererMemory } from './helpers.js'

const CUBE = 'e2e/fixtures/cube.glb'
const SIZE = '1.00 x 1.00 x 1.00 m'

// The one exception to the suite's 60 s test timeout. 50 import-and-delete rounds under software WebGL cannot fit in 60 s,
// and this spec runs alone, in the `memory` project after every other project has finished, so it starves nothing.
test.setTimeout(180_000)

test('adding and removing 50 models returns GPU memory to baseline', async ({ page }) => {
  await page.goto('/?e2e')
  // The browser hook is installed by the canvas once it is up: wait for it before the first read.
  await page.waitForFunction(() => '__lightStudioE2E' in window)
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

test('switching the environment 20 times returns GPU memory to baseline', async ({ page }) => {
  await page.goto('/?e2e')
  // The browser hook is installed by the canvas once it is up: wait for it before the first read.
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  await expect(page.getByText('Empty scene')).toBeVisible()
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled() // the scene has been entered (which sets the view)
  await press(page, 'Lit')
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
  const choose = async (label: string) => {
    await press(page, 'Environment')
    await activate(page, page.getByRole('radio', { name: label, exact: true }))
    await expect(page.getByRole('radio', { name: label, exact: true })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
  }
  const lighting = () => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { environmentId: string | null } } }).__lightStudioE2E.sceneEnvironment().environmentId)
  const loaded = async (label: string) => {
    const before = await lighting()
    await choose(label)
    // The image has been decoded and is the scene's lighting: a different texture than before (or none, for None).
    await expect.poll(async () => (label === 'None' ? (await lighting()) === null : (await lighting()) !== null && (await lighting()) !== before), { timeout: 20_000 }).toBe(true)
    await expect.poll(() => environmentStats(page)).toEqual({ environments: label === 'None' ? 0 : 1, references: label === 'None' ? 0 : 1 })
    return settled()
  }
  await loaded('None')
  // One round first: on first use three.js makes the filtering geometry and render targets of its own (kept for the renderer's life), so measure after it.
  await loaded('Interior')
  await loaded('None')
  const baseline = await settled()
  let withImage = 0
  for (let i = 0; i < 20; i++) {
    const m = await loaded(i % 2 === 0 ? 'Overcast sky' : 'Sunny sky')
    if (i === 0) {
      withImage = m.textures
      expect(withImage).toBeGreaterThan(baseline.textures) // the image and the lighting copy three.js made of it
    }
    expect(m.textures).toBe(withImage) // every switch swaps one image for another: nothing accumulates
  }
  await loaded('None')
  await expect.poll(() => rendererMemory(page)).toEqual(baseline)
})

test('toggling clay 20 times with a model in the scene returns GPU memory to baseline', async ({ page }) => {
  await page.goto('/?e2e')
  // The browser hook is installed by the canvas once it is up: wait for it before the first read.
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  await expect(page.getByText('Empty scene')).toBeVisible()
  await importModel(page, CUBE)
  await expect(page.getByLabel('Size', { exact: true })).toHaveText(SIZE)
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
  const toggle = async (on: boolean) => {
    await activate(page, page.getByRole('button', { name: 'Clay', exact: true }))
    await expect(page.getByRole('button', { name: 'Clay', exact: true })).toHaveAttribute('aria-pressed', String(on))
  }
  // One round first: the first clay frame makes the renderer's own one-time resources.
  await toggle(true)
  await settled()
  await toggle(false)
  const baseline = await settled()
  for (let i = 0; i < 20; i++) {
    await toggle(true)
    await toggle(false)
  }
  expect(await settled()).toEqual(baseline)
  expect(await cacheStats(page)).toEqual({ models: 1, references: 1 })
  await press(page, 'Delete')
  await expect(page.getByRole('treeitem')).toHaveCount(0)
  await expect.poll(() => cacheStats(page)).toEqual({ models: 0, references: 0 })
})
