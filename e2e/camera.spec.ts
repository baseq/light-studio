import { expect, test, type Page } from '@playwright/test'
import { activate, colourPixelNear, holdDrag, press, readStoredScene, screenPointAtWorld, tapNode, nodeIdOf, fill } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const pressed = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** The active camera's helper colour (CAMERA_COLOUR / ACTIVE_CAMERA_COLOUR in src/engine/CameraObject.tsx), as sRGB. */
const ACTIVE_RGB: [number, number, number] = [0xff, 0xb0, 0x2e]

async function fresh(page: Page) {
  await page.goto('/?e2e')
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
}

async function addCamera(page: Page) {
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(page.getByRole('treeitem', { name: 'Camera 1', exact: true })).toBeVisible()
}

type StoredCamera = { kind: string; focalLength: number; fNumber: number; transform: { position: { x: number; y: number; z: number } } }
const storedCamera = async (page: Page): Promise<StoredCamera | null> => {
  try {
    return (Object.values(JSON.parse(await readStoredScene(page)).nodes as Record<string, StoredCamera>).find((n) => n.kind === 'camera') ?? null)
  } catch {
    return null // the file is being written
  }
}

test('the Add menu adds a selected camera, which is the active camera, and Scale is unavailable for it', async ({ page }) => {
  await fresh(page)
  await addCamera(page)
  await expect(field(page, 'Name')).toHaveValue('Camera 1')
  await expect(page.getByRole('treeitem', { name: 'Camera 1', exact: true }).getByRole('img', { name: 'Active camera' })).toBeVisible()
  await expect(field(page, 'Focal length value')).toHaveValue('35')
  await expect(pressed(page, 'Scale')).toBeDisabled()
  await expect(pressed(page, 'Rotate')).toBeEnabled()
  await expect(field(page, 'Scale X')).toHaveCount(0)
  await page.keyboard.press('r')
  await expect(pressed(page, 'Scale')).toHaveAttribute('aria-pressed', 'false')
  await press(page, 'Undo') // the camera and its becoming active are one step
  await expect(page.getByRole('treeitem', { name: 'Camera 1', exact: true })).toHaveCount(0)
})

test('a focal length set with the slider is one undo step and survives a reload', async ({ page }) => {
  await fresh(page)
  await addCamera(page)
  const slider = field(page, 'Focal length')
  const b = (await slider.boundingBox())!
  const y = b.y + b.height / 2
  const start = Number(await field(page, 'Focal length value').inputValue())
  const drag = await holdDrag(page, { x: b.x + b.width * 0.3, y })
  try {
    await drag.moveTo({ x: b.x + b.width * 0.8, y })
  } finally {
    await drag.release()
  }
  const set = Number(await field(page, 'Focal length value').inputValue())
  expect(set).toBeGreaterThan(start)
  await press(page, 'Undo') // the whole drag is one step
  await expect(field(page, 'Focal length value')).toHaveValue(String(start))
  await press(page, 'Redo')
  await expect(field(page, 'Focal length value')).toHaveValue(String(set))
  await expect.poll(async () => (await storedCamera(page))?.focalLength).toBe(set)
  await page.reload()
  await activate(page, page.getByRole('treeitem', { name: 'Camera 1', exact: true }))
  await expect(field(page, 'Focal length value')).toHaveValue(String(set))
  await expect(page.getByRole('treeitem', { name: 'Camera 1', exact: true }).getByRole('img', { name: 'Active camera' })).toBeVisible()
})

test('the inspector shows 39.6 and 27.0 degrees for 50 mm on a full-frame sensor', async ({ page }) => {
  await fresh(page)
  await addCamera(page)
  await press(page, '50 mm')
  await expect(page.getByLabel('Field of view', { exact: true })).toHaveText('39.6° horizontal, 27.0° vertical')
  await press(page, '135 mm')
  await expect(page.getByLabel('Field of view', { exact: true })).toHaveText('15.2° horizontal, 10.2° vertical')
})

test('the frustum is drawn: the focus rectangle has its corner at the focus distance, in the helper colour', async ({ page }) => {
  await fresh(page)
  await addCamera(page)
  // A new camera is at (0, 1.6, 4) looking along -Z with a 35 mm lens on 36 x 24 mm, focused at 3 m: the focus plane is z = 1 and its
  // half extents are the sensor over twice the focal length, times the distance.
  const halfW = (3 * 36) / (2 * 35)
  const halfH = (3 * 24) / (2 * 35)
  const corner = await screenPointAtWorld(page, { x: halfW, y: 1.6 + halfH, z: 1 })
  await expect.poll(() => colourPixelNear(page, corner, ACTIVE_RGB, 3)).toBe(true)
  // A thin line is blended with the background on a high-density screen, so the side is looked for with a wider tolerance (the grid's greys still differ in blue).
  // The middle of the rectangle's right side lies on no edge: only the focus rectangle is drawn there, and it moves away with the focus.
  const side = await screenPointAtWorld(page, { x: halfW, y: 1.6, z: 1 })
  await expect.poll(() => colourPixelNear(page, side, ACTIVE_RGB, 4, 100)).toBe(true)
  await fill(page, 'Focus distance value', '6')
  await expect.poll(() => colourPixelNear(page, side, ACTIVE_RGB, 4, 100)).toBe(false)
})

test('a camera is selected by tapping its body, and Set from view moves it in one undo step', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await addCamera(page)
  // At its default place the camera sits at the left edge of the default view, so it is first moved above the box, in full view.
  await fill(page, 'Position Z', '0')
  const camera = await nodeIdOf(page, 'Camera 1')
  await tapNode(page, await nodeIdOf(page, 'Box 1'))
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  await tapNode(page, camera)
  await expect(field(page, 'Name')).toHaveValue('Camera 1')
  await press(page, 'Set from view')
  await expect.poll(async () => (await storedCamera(page))?.transform.position.z).not.toBe(0)
  await press(page, 'Undo')
  await expect(field(page, 'Position Z')).toHaveValue('0')
})
