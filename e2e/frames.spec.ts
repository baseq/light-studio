import { expect, test, type Page } from '@playwright/test'
import { activate, dragEmptyArea, fill, framesRenderedDuring, importModel, nodeIdOf, pixelColour, press, screenPointAtWorld, settled } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const differs = (a: number[], b: number[]) => a.some((v, i) => Math.abs(v - b[i]!) > 6)

async function fresh(page: Page) {
  await page.goto('/?e2e')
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
