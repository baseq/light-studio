import { test, expect, activate, deselect, importModel, distinctPixelColours, fill, luminanceAtWorld, nodeIdOf, pixelColour, press, screenPointOf, requireFloatTargets } from './helpers.js'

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

test('shadows come back after a lost WebGL context is restored', async ({ page }) => {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sun')
  await fill(page, 'Elevation value', '45')
  await fill(page, 'Azimuth value', '270')
  const shadowed = { x: 1, y: 0, z: 0 }
  const litPoint = { x: 1, y: 0, z: 3 }
  const ratio = async () => {
    const [s, l] = [await luminanceAtWorld(page, shadowed), await luminanceAtWorld(page, litPoint)]
    requireFloatTargets(s === null || l === null)
    return (s as number) / (l as number)
  }
  expect(await ratio()).toBeLessThan(0.5)
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!
    const w = window as unknown as { __lose: WEBGL_lose_context }
    w.__lose = gl.getExtension('WEBGL_lose_context')!
    w.__lose.loseContext()
  })
  await expect(page.getByText('Graphics paused')).toBeVisible()
  await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext())
  await expect(page.getByText('Graphics paused')).toBeHidden()
  await expect.poll(ratio, { timeout: 20_000 }).toBeLessThan(0.5)
  // And the ground is not shadowed where nothing blocks the light.
  const [s2, l2] = [await luminanceAtWorld(page, { x: -2, y: 0, z: 3 }), await luminanceAtWorld(page, litPoint)]
  expect(Math.abs((s2 as number) / (l2 as number) - 1)).toBeLessThan(0.05)
})

test('a model and an HDRI come back after a lost WebGL context', async ({ page }) => {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await importModel(page, 'e2e/fixtures/cube.glb')
  const id = await nodeIdOf(page, 'cube')
  await press(page, 'Lit')
  await press(page, 'Environment')
  await activate(page, page.getByRole('radio', { name: 'Overcast sky', exact: true }))
  await page.keyboard.press('Escape')
  await deselect(page) // so the gizmo does not cover the model
  await expect(page.getByText('Nothing selected', { exact: true })).toBeVisible()
  const modelPoint = await screenPointOf(page, id)
  const canvasBox = (await page.locator('canvas').boundingBox())!
  const skyPoint = { x: canvasBox.x + canvasBox.width / 2, y: canvasBox.y + 20 } // above the horizon: the sky
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) <= 6)
  // The image is decoded and is the sky and the light.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { hasEnvironment: boolean; hasTextureBackground: boolean } } }).__lightStudioE2E.sceneEnvironment()), { timeout: 20_000 })
    .toEqual(expect.objectContaining({ hasEnvironment: true, hasTextureBackground: true }))
  await expect.poll(async () => close(await pixelColour(page, skyPoint), [0x22, 0x22, 0x22]), { timeout: 20_000 }).toBe(false)
  const model = await pixelColour(page, modelPoint)
  const sky = await pixelColour(page, skyPoint)

  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!
    const w = window as unknown as { __lose: WEBGL_lose_context }
    w.__lose = gl.getExtension('WEBGL_lose_context')!
    w.__lose.loseContext()
  })
  await expect(page.getByText('Graphics paused')).toBeVisible()
  await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext())
  await expect(page.getByText('Graphics paused')).toBeHidden()
  await expect.poll(async () => close(await pixelColour(page, modelPoint), model), { timeout: 20_000 }).toBe(true)
  await expect.poll(async () => close(await pixelColour(page, skyPoint), sky), { timeout: 20_000 }).toBe(true)
})

test('float render targets are available on desktop, where the accuracy tests require them', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the accuracy tests require float render targets on the desktop project only')
  await page.goto('/?e2e')
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  const supported = await page.evaluate(() => (window as unknown as { __lightStudioE2E: { floatRenderTargets(): boolean } }).__lightStudioE2E.floatRenderTargets())
  expect(supported, 'EXT_color_buffer_float on WebGL2').toBe(true)
  expect(await luminanceAtWorld(page, { x: 0, y: 0, z: 0 })).not.toBeNull()
})
