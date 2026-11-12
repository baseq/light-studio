import { expect, test, type Page } from '@playwright/test'
import { activate, colourPixelNear, holdDrag, press, readStoredScene, screenPointAtWorld, screenPointOf, tapNode, nodeIdOf, fill } from './helpers.js'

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

type Vec = { x: number; y: number; z: number }
type Placed = { position: Vec; yawDeg: number }

/** Where the selected camera is, from the inspector (position and its yaw: a new camera is level, so only Rotation Y is non-zero). */
async function placed(page: Page): Promise<Placed> {
  const n = async (label: string) => Number(await field(page, label).inputValue())
  expect(await n('Rotation X')).toBeCloseTo(0, 2)
  expect(await n('Rotation Z')).toBeCloseTo(0, 2)
  return { position: { x: await n('Position X'), y: await n('Position Y'), z: await n('Position Z') }, yawDeg: await n('Rotation Y') }
}

/** The world point of a point given in the camera's own space (it looks along -Z), for a camera placed by `placed`. */
function toWorld(c: Placed, local: Vec): Vec {
  const a = (c.yawDeg * Math.PI) / 180
  return { x: c.position.x + local.x * Math.cos(a) + local.z * Math.sin(a), y: c.position.y + local.y, z: c.position.z - local.x * Math.sin(a) + local.z * Math.cos(a) }
}

/** The canvas rectangle on the page. */
const canvasRect = async (page: Page) => (await page.locator('canvas').boundingBox())!

/** The body's pickable volume in the camera's space: the body and lens bounds plus 5 cm (see PICK_* in src/engine/CameraObject.tsx). */
const PICK = { x: 0.155, y: 0.185, zFront: -0.375, zBack: 0.355 }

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

async function stageScene(page: Page) {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sphere')
  await fill(page, 'Position X', '1.2')
  await addCamera(page)
}

test('a new camera appears in full view, facing the objects, and its pickable volume is a usable tap target', async ({ page }) => {
  await stageScene(page)
  const cam = await placed(page)
  const rect = await canvasRect(page)
  const origin = await screenPointOf(page, await nodeIdOf(page, 'Camera 1'))
  const margin = 40
  expect(origin.x).toBeGreaterThan(rect.x + margin)
  expect(origin.x).toBeLessThan(rect.x + rect.width - margin)
  expect(origin.y).toBeGreaterThan(rect.y + margin)
  expect(origin.y).toBeLessThan(rect.y + rect.height - margin)
  expect(cam.position.y).toBe(1.6)
  // It looks horizontally at the box at the origin: the origin lies straight ahead of it.
  const ahead = toWorld(cam, { x: 0, y: 0, z: -Math.hypot(cam.position.x, cam.position.z) })
  expect(Math.hypot(ahead.x, ahead.z)).toBeLessThan(0.01)
  // The size of the tap target on screen: the page-space bounds of the eight corners of the pickable volume.
  const corners = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) => [PICK.zFront, PICK.zBack].map((z) => ({ x: sx * PICK.x, y: sy * PICK.y, z }))))
  const pts = await Promise.all(corners.map((c) => screenPointAtWorld(page, toWorld(cam, c))))
  const width = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))
  const height = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))
  test.info().annotations.push({ type: 'pick-size', description: `${Math.round(width)} x ${Math.round(height)} px` })
  // The body is 36 to 47 px wide and 58 to 76 px tall on the three projects: its height is a 44 px target, and the camera is also selectable
  // by its hierarchy row, which is at least 44 px tall.
  expect(height).toBeGreaterThanOrEqual(44)
  expect((await page.getByRole('treeitem', { name: 'Camera 1', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  // Tapped where it was created, with no move first.
  await tapNode(page, await nodeIdOf(page, 'Box 1'))
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  await tapNode(page, await nodeIdOf(page, 'Camera 1'))
  await expect(field(page, 'Name')).toHaveValue('Camera 1')
})

test('a second camera does not sit on top of the first', async ({ page }) => {
  await stageScene(page)
  const first = await placed(page)
  const firstPoint = await screenPointOf(page, await nodeIdOf(page, 'Camera 1'))
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(field(page, 'Name')).toHaveValue('Camera 2')
  const second = await placed(page)
  expect(Math.hypot(second.position.x - first.position.x, second.position.z - first.position.z)).toBeGreaterThanOrEqual(0.7)
  const secondPoint = await screenPointOf(page, await nodeIdOf(page, 'Camera 2'))
  expect(Math.hypot(secondPoint.x - firstPoint.x, secondPoint.y - firstPoint.y)).toBeGreaterThan(30)
  // Tapping each selects it.
  await tapNode(page, await nodeIdOf(page, 'Camera 1'))
  await expect(field(page, 'Name')).toHaveValue('Camera 1')
  await tapNode(page, await nodeIdOf(page, 'Camera 2'))
  await expect(field(page, 'Name')).toHaveValue('Camera 2')
})

/** Per-channel tolerance for finding the helper's colour on a thin antialiased line; the smallest value that held on all three projects: 10 and 5 failed on some runs, 20 passed 5 of 5 repeats on each. */
const LINE_TOLERANCE = 20

test('the frustum is drawn: the focus rectangle has its corner at the focus distance, in the helper colour', async ({ page }) => {
  await stageScene(page)
  const cam = await placed(page)
  // 35 mm lens on 36 x 24 mm, focused at 3 m: the focus plane is 3 m ahead and its half extents are the sensor over twice the focal length, times the distance.
  const halfW = (3 * 36) / (2 * 35)
  const halfH = (3 * 24) / (2 * 35)
  const corner = await screenPointAtWorld(page, toWorld(cam, { x: halfW, y: halfH, z: -3 }))
  await expect.poll(() => colourPixelNear(page, corner, ACTIVE_RGB, 4, LINE_TOLERANCE)).toBe(true)
  // The middle of the rectangle's right side lies on no edge: only the focus rectangle is drawn there, and it moves away with the focus.
  const side = await screenPointAtWorld(page, toWorld(cam, { x: halfW, y: 0, z: -3 }))
  await expect.poll(() => colourPixelNear(page, side, ACTIVE_RGB, 4, LINE_TOLERANCE)).toBe(true)
  await fill(page, 'Focus distance value', '6')
  await expect.poll(() => colourPixelNear(page, side, ACTIVE_RGB, 4, LINE_TOLERANCE)).toBe(false)
})

test('Set from view moves a camera in one undo step', async ({ page }) => {
  await stageScene(page)
  const before = await placed(page)
  await press(page, 'Set from view')
  await expect.poll(async () => (await storedCamera(page))?.transform.position.z).not.toBe(before.position.z)
  await press(page, 'Undo')
  await expect(field(page, 'Position Z')).toHaveValue(String(before.position.z))
})
