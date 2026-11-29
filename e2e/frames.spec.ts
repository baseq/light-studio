import { type Page } from '@playwright/test'
import { test, expect, activate, dragEmptyArea, fill, framesRenderedDuring, gizmoHandleAt, holdDrag, importModel, nodeIdOf, pixelColour, press, redPixelNear, removeStoredAssets, screenAxisOf, screenPointAtWorld, settled, storedNodes, savedToStorage } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const differs = (a: number[], b: number[]) => a.some((v, i) => Math.abs(v - b[i]!) > 6)

async function fresh(page: Page) {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
}

/**
 * A 3 m box on the floor at the origin and a point on its +Z face, well away from the transform gizmo that is drawn at the
 * box's centre, so a pixel there shows the box and not the gizmo. Nothing touches the canvas after the setup.
 */
async function bigBox(page: Page) {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  for (const axis of ['X', 'Y', 'Z']) await fill(page, `Scale ${axis}`, '3')
  await fill(page, 'Position Y', '1.5')
  return { face: { x: 1.2, y: 0.3, z: 1.5 } }
}

/** The page pixel at a world point, now. */
const pixelAt = async (page: Page, world: { x: number; y: number; z: number }) => pixelColour(page, await screenPointAtWorld(page, world))

/** Waits, with no pointer on the canvas, until the pixel differs from `from`; returns the new pixel. */
async function changedFrom(page: Page, world: { x: number; y: number; z: number }, from: number[]): Promise<number[]> {
  let now: number[] = from
  await expect
    .poll(async () => {
      now = await pixelAt(page, world)
      return differs(now, from)
    }, { timeout: 15_000 })
    .toBe(true)
  return now
}

test('an idle scene renders no frames, in Layout and in Lit view with a shadow-casting light', async ({ page }) => {
  await bigBox(page)
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
  await press(page, 'Add')
  await press(page, 'Sun') // switches to Lit view; a sun casts shadows by default
  await expect(page.getByRole('button', { name: 'Lit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(field(page, 'Cast shadows')).toBeChecked()
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

test('a colour edit shows without touching the canvas', async ({ page }) => {
  const { face } = await bigBox(page)
  const before = await changedFrom(page, face, [-100, -100, -100]) // wait for the box to be drawn
  await fill(page, 'Colour', '#ff0000')
  const after = await changedFrom(page, face, before)
  expect(after[0]).toBeGreaterThan(after[2]! + 30)
})

test('an inspector transform edit, then undo, show without touching the canvas', async ({ page }) => {
  const { face } = await bigBox(page)
  const before = await changedFrom(page, face, [-100, -100, -100])
  await fill(page, 'Position X', '-12')
  const away = await changedFrom(page, face, before)
  await press(page, 'Undo')
  await expect.poll(async () => differs(await pixelAt(page, face), away), { timeout: 15_000 }).toBe(true)
  expect(differs(await pixelAt(page, face), before)).toBe(false)
})

test('hiding a node shows without touching the canvas', async ({ page }) => {
  const { face } = await bigBox(page)
  const before = await changedFrom(page, face, [-100, -100, -100])
  await activate(page, page.getByLabel('Visible', { exact: true }))
  await changedFrom(page, face, before)
})

test('switching to Lit view, then adding a light, show without touching the canvas', async ({ page }) => {
  const { face } = await bigBox(page)
  const layout = await changedFrom(page, face, [-100, -100, -100])
  await press(page, 'Lit')
  const unlit = await changedFrom(page, face, layout)
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  await fill(page, 'Position X', '1.2')
  await fill(page, 'Position Y', '0.3')
  await fill(page, 'Position Z', '2.5')
  const lit = await changedFrom(page, face, unlit)
  expect(lit[0]! + lit[1]! + lit[2]!).toBeGreaterThan(unlit[0]! + unlit[1]! + unlit[2]!)
})

test('a model that finishes loading is drawn without touching the canvas', async ({ page }) => {
  await fresh(page)
  await importModel(page, 'e2e/fixtures/cube.glb')
  const id = await nodeIdOf(page, 'cube')
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  // The cube's +Z face, off the gizmo at its centre. Compare with the empty background.
  const face = { x: 0.35, y: 0.15, z: 0.5 }
  const b = (await page.locator('canvas').boundingBox())!
  const empty = await pixelColour(page, { x: b.x + 30, y: b.y + 30 })
  expect(id).toBeTruthy()
  await expect.poll(async () => differs(await pixelAt(page, face), empty), { timeout: 20_000 }).toBe(true)
})

test('orbit damping keeps rendering until the camera settles, then stops', async ({ page }) => {
  await bigBox(page)
  await settled(page)
  await dragEmptyArea(page, { dx: 120, dy: 0 })
  const rendered = await framesRenderedDuring(page, 10)
  expect(rendered).toBeGreaterThan(1)
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

test('an idle scene with clay on and a model renders no frames', async ({ page }) => {
  await fresh(page)
  await importModel(page, 'e2e/fixtures/cube.glb')
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await press(page, 'Clay')
  await expect(page.getByRole('button', { name: 'Clay', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

/** A 1 m box on the floor, selected, and a world point on the +Z face of its copy (the copy is 0.5 m to the +X side), where nothing else is drawn. */
const COPY_FACE = { x: 0.8, y: 0.2, z: 0.5 }
const waitForDrawn = (page: Page, world: { x: number; y: number; z: number }) => changedFrom(page, world, [-100, -100, -100])

test('redo shows without touching the canvas', async ({ page }) => {
  const { face } = await bigBox(page)
  const before = await changedFrom(page, face, [-100, -100, -100])
  await fill(page, 'Position X', '-12')
  const away = await changedFrom(page, face, before)
  await press(page, 'Undo')
  await expect.poll(async () => differs(await pixelAt(page, face), away), { timeout: 15_000 }).toBe(true)
  await press(page, 'Redo')
  await expect.poll(async () => differs(await pixelAt(page, face), before), { timeout: 15_000 }).toBe(true)
  expect(differs(await pixelAt(page, face), away)).toBe(false)
})

test('deleting the selected object removes it from the frame without touching the canvas', async ({ page }) => {
  const { face } = await bigBox(page)
  const before = await changedFrom(page, face, [-100, -100, -100])
  await press(page, 'Delete')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveCount(0)
  await changedFrom(page, face, before)
})

test('duplicating the selected object shows the copy without touching the canvas', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Position Y', '0.5')
  const empty = await waitForDrawn(page, COPY_FACE)
  await press(page, 'Duplicate')
  await expect(page.getByRole('treeitem', { name: 'Box 1 copy', exact: true })).toBeVisible()
  await changedFrom(page, COPY_FACE, empty)
})

test('a slider dragged in the inspector changes the light while the finger is still down', async ({ page }) => {
  const { face } = await bigBox(page)
  await press(page, 'Lit')
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  await fill(page, 'Position X', '1.2')
  await fill(page, 'Position Y', '0.3')
  await fill(page, 'Position Z', '2.5')
  const slider = page.getByLabel('Output (lumens)', { exact: true })
  const lit = await changedFrom(page, face, [-100, -100, -100])
  // The position rows are sliders now (M3 Task 5b), so the inspector is taller: on a short screen the slider is scrolled to first.
  await slider.scrollIntoViewIfNeeded()
  const b = (await slider.boundingBox())!
  const y = b.y + b.height / 2
  const drag = await holdDrag(page, { x: b.x + b.width * 0.5, y })
  try {
    await drag.moveTo({ x: b.x + b.width * 0.05, y })
    const dimmer = await changedFrom(page, face, lit) // nothing touches the canvas, and the pointer is still down
    await drag.moveTo({ x: b.x + b.width * 0.95, y })
    const brighter = await changedFrom(page, face, dimmer)
    expect(brighter[0]! + brighter[1]! + brighter[2]!).toBeGreaterThan(dimmer[0]! + dimmer[1]! + dimmer[2]!)
  } finally {
    await drag.release()
  }
})

test('a gizmo drag moves the object on screen while the pointer is still down', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Position Y', '0.5')
  const id = await nodeIdOf(page, 'Box 1')
  const face = { x: 0.3, y: 0.15, z: 0.5 }
  const before = await waitForDrawn(page, face)
  const dir = await screenAxisOf(page, id, 'x')
  const from = await gizmoHandleAt(page, id, 'X')
  const drag = await holdDrag(page, from)
  try {
    await drag.moveTo({ x: from.x + dir.x * 220, y: from.y + dir.y * 220 })
    await changedFrom(page, face, before) // the box left the point; the pointer has not been lifted
  } finally {
    await drag.release()
  }
})

test('a model whose file is missing is drawn as a placeholder without touching the canvas', async ({ page }) => {
  await fresh(page)
  await importModel(page, 'e2e/fixtures/cube.glb')
  await expect(page.getByLabel('Size', { exact: true })).toHaveText('1.00 x 1.00 x 1.00 m')
  await expect.poll(async () => (await storedNodes(page)).some((n) => n.name === 'cube'), { timeout: 15_000 }).toBe(true)
  await removeStoredAssets(page)
  await page.reload()
  const row = page.getByRole('treeitem', { name: 'cube', exact: true })
  await expect(row.getByLabel('Missing file')).toBeVisible()
  // The placeholder is a red wireframe box centred on the node: look for its bottom front edge, which no label or grid line overlaps.
  await savedToStorage(page)
  const position = (await storedNodes(page)).find((n) => n.name === 'cube')!.transform.position
  const edge = { x: position.x, y: position.y - 0.5, z: position.z + 0.5 }
  await expect.poll(async () => redPixelNear(page, await screenPointAtWorld(page, edge)), { timeout: 20_000 }).toBe(true)
})

test('the gizmo disappears when the tab becomes read-only, without touching the canvas', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Position Y', '0.5')
  const id = await nodeIdOf(page, 'Box 1')
  await expect.poll(() => page.evaluate((n) => (window as unknown as { __lightStudioE2E: { gizmoHandlePoint(id: string, h: string): unknown } }).__lightStudioE2E.gizmoHandlePoint(n, 'X'), id)).not.toBeNull()
  const handle = await gizmoHandleAt(page, id, 'X')
  const withGizmo = await pixelColour(page, handle)
  // Deleting the scene fails: the session gives up the scene and the tab stays open, read-only.
  await page.evaluate(() => {
    FileSystemDirectoryHandle.prototype.removeEntry = () => Promise.reject(new DOMException('refused', 'QuotaExceededError'))
  })
  await press(page, 'Scene menu')
  await press(page, 'Delete scene')
  await activate(page, page.getByRole('dialog', { name: 'Delete this scene?' }).getByRole('button', { name: 'Delete', exact: true }))
  await expect(page.getByText(/can no longer be edited/)).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => page.evaluate((n) => (window as unknown as { __lightStudioE2E: { gizmoHandlePoint(id: string, h: string): unknown } }).__lightStudioE2E.gizmoHandlePoint(n, 'X'), id)).toBeNull()
  // The frame itself no longer shows the handle.
  await expect.poll(async () => differs(await pixelColour(page, handle), withGizmo), { timeout: 15_000 }).toBe(true)
})

test('the scene comes back after the WebGL context is lost and restored', async ({ page }) => {
  const { face } = await bigBox(page)
  const before = await changedFrom(page, face, [-100, -100, -100])
  const supported = await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_lose_context')
    if (!ext) return false
    ;(window as unknown as { __lose: WEBGL_lose_context }).__lose = ext
    ext.loseContext()
    return true
  })
  test.skip(!supported, 'this browser has no WEBGL_lose_context')
  await expect(page.getByText('Graphics paused', { exact: true })).toBeVisible()
  await page.evaluate(() => (window as unknown as { __lose: WEBGL_lose_context }).__lose.restoreContext())
  await expect(page.getByText('Graphics paused', { exact: true })).toBeHidden()
  await expect.poll(async () => differs(await pixelAt(page, face), before), { timeout: 15_000 }).toBe(false)
})

test('switching to another scene repaints with that scene, and back', async ({ page }) => {
  const { face } = await bigBox(page)
  const withBox = await changedFrom(page, face, [-100, -100, -100])
  await expect.poll(async () => (await storedNodes(page)).some((n) => n.name === 'Box 1'), { timeout: 15_000 }).toBe(true)
  await press(page, 'Scene menu')
  await press(page, 'Rename')
  await page.getByLabel('Scene name').fill('Boxes')
  await press(page, 'Save name')
  await press(page, 'Scene menu')
  await press(page, 'New scene')
  // The New scene dialog (M3 Task 5b): its default size.
  await press(page, 'Create')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveCount(0)
  const empty = await changedFrom(page, face, withBox)
  await press(page, 'Scene menu')
  await press(page, 'Open…')
  await press(page, 'Open Boxes')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
  await expect.poll(async () => differs(await pixelAt(page, face), empty), { timeout: 15_000 }).toBe(true)
})
