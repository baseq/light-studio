import { expect, test, type Page } from '@playwright/test'
import { horizontalFovDeg, verticalFovDeg } from '../src/core/optics/lens.js'
import { activate, deselect, colourPixelNear, holdDrag, press, readStoredScene, screenPointAtWorld, screenPointOf, tapNode, nodeIdOf, fill } from './helpers.js'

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
type Placed = { position: Vec; rotationDeg: Vec }

/** Where the selected camera is and how it is turned, from the inspector (the fields' Euler angles, order YXZ). */
async function placed(page: Page): Promise<Placed> {
  const n = async (label: string) => Number(await field(page, label).inputValue())
  return {
    position: { x: await n('Position X'), y: await n('Position Y'), z: await n('Position Z') },
    rotationDeg: { x: await n('Rotation X'), y: await n('Rotation Y'), z: await n('Rotation Z') },
  }
}

/** The world point of a point given in the camera's own space (it looks along -Z), for a camera placed by `placed`: Ry * Rx * Rz. */
function toWorld(c: Placed, local: Vec): Vec {
  const [ax, ay, az] = [c.rotationDeg.x, c.rotationDeg.y, c.rotationDeg.z].map((d) => (d * Math.PI) / 180) as [number, number, number]
  const z = { x: local.x * Math.cos(az) - local.y * Math.sin(az), y: local.x * Math.sin(az) + local.y * Math.cos(az), z: local.z }
  const x = { x: z.x, y: z.y * Math.cos(ax) - z.z * Math.sin(ax), z: z.y * Math.sin(ax) + z.z * Math.cos(ax) }
  const y = { x: x.x * Math.cos(ay) + x.z * Math.sin(ay), y: x.y, z: -x.x * Math.sin(ay) + x.z * Math.cos(ay) }
  return { x: c.position.x + y.x, y: c.position.y + y.y, z: c.position.z + y.z }
}

/** The camera-space coordinates of a world point: the inverse of `toWorld` (the transpose of Ry * Rx * Rz applied to the offset). */
function toLocal(c: Placed, world: Vec): Vec {
  const [ax, ay, az] = [c.rotationDeg.x, c.rotationDeg.y, c.rotationDeg.z].map((d) => (d * Math.PI) / 180) as [number, number, number]
  const d = { x: world.x - c.position.x, y: world.y - c.position.y, z: world.z - c.position.z }
  const y = { x: d.x * Math.cos(ay) - d.z * Math.sin(ay), y: d.y, z: d.x * Math.sin(ay) + d.z * Math.cos(ay) }
  const x = { x: y.x, y: y.y * Math.cos(ax) + y.z * Math.sin(ax), z: -y.y * Math.sin(ax) + y.z * Math.cos(ax) }
  return { x: x.x * Math.cos(az) + x.y * Math.sin(az), y: -x.x * Math.sin(az) + x.y * Math.cos(az), z: x.z }
}

/** The canvas rectangle on the page. */
const canvasRect = async (page: Page) => (await page.locator('canvas').boundingBox())!

/** The body and lens barrel's bounds in the camera's space (BODY_SIZE, BODY_CENTRE_Z, LENS_LENGTH in src/engine/CameraObject.tsx). */
const BODY = { x: 0.105, y: 0.135, zFront: -0.325, zBack: 0.305 }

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
  // The body (box and lens barrel, in the camera's space) is inside the canvas with at least 40 px to spare on every side.
  const margin = 40
  const bodyCorners = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) => [BODY.zFront, BODY.zBack].map((z) => ({ x: sx * BODY.x, y: sy * BODY.y, z }))))
  const body = await Promise.all(bodyCorners.map((c) => screenPointAtWorld(page, toWorld(cam, c))))
  const edges = { left: Math.min(...body.map((p) => p.x)) - rect.x, right: rect.x + rect.width - Math.max(...body.map((p) => p.x)), top: Math.min(...body.map((p) => p.y)) - rect.y, bottom: rect.y + rect.height - Math.max(...body.map((p) => p.y)) }
  test.info().annotations.push({ type: 'body-margins', description: JSON.stringify(Object.fromEntries(Object.entries(edges).map(([k, v]) => [k, Math.round(v)]))) })
  for (const v of Object.values(edges)) expect(v).toBeGreaterThanOrEqual(margin)
  expect(cam.position.y).toBe(1.6)
  // It is not rolled, and the box at the origin is inside its field of view: the direction to the box centre is within half the horizontal
  // and half the vertical field of view of -Z (35 mm on a 36 x 24 mm sensor, from the core optics functions).
  expect(cam.rotationDeg.z).toBeCloseTo(0, 2)
  const box = toLocal(cam, { x: 0, y: 0.5, z: 0 })
  expect(box.z).toBeLessThan(0)
  const halfH = horizontalFovDeg(36, 35) / 2
  const halfV = verticalFovDeg(24, 35) / 2
  expect((Math.atan2(Math.abs(box.x), -box.z) * 180) / Math.PI).toBeLessThan(halfH)
  expect((Math.atan2(Math.abs(box.y), -box.z) * 180) / Math.PI).toBeLessThan(halfV)
  expect(cam.rotationDeg.x).toBeLessThan(0) // tilted down toward it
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

test('add, add, delete the first, add: the two cameras left are at least 0.5 m apart', async ({ page }) => {
  await stageScene(page)
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(field(page, 'Name')).toHaveValue('Camera 2')
  await activate(page, page.getByRole('treeitem', { name: 'Camera 1', exact: true }))
  await press(page, 'Delete')
  await expect(page.getByRole('treeitem', { name: 'Camera 1', exact: true })).toHaveCount(0)
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(page.getByRole('treeitem', { name: /^Camera \d$/ })).toHaveCount(2)
  const third = await placed(page)
  await activate(page, page.getByRole('treeitem', { name: 'Camera 2', exact: true }))
  const second = await placed(page)
  expect(Math.hypot(third.position.x - second.position.x, third.position.y - second.position.y, third.position.z - second.position.z)).toBeGreaterThanOrEqual(0.5)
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
  // Focused at 0.5 m the rectangle is in front of the box (a rectangle behind it would be hidden by it); the camera is tilted, so the points are found with its full rotation.
  await fill(page, 'Focus distance value', '0.5')
  const cam = await placed(page)
  // 35 mm lens on 36 x 24 mm: the focus plane is 0.5 m ahead and its half extents are the sensor over twice the focal length, times the distance.
  const halfW = (0.5 * 36) / (2 * 35)
  const halfH = (0.5 * 24) / (2 * 35)
  // Nothing selected, so the gizmo (drawn at the camera, close to the small rectangle) cannot cover the line.
  await deselect(page)
  const corner = await screenPointAtWorld(page, toWorld(cam, { x: halfW, y: halfH, z: -0.5 }))
  await expect.poll(() => colourPixelNear(page, corner, ACTIVE_RGB, 4, LINE_TOLERANCE)).toBe(true)
  // The middles of the rectangle's sides lie on no edge: only the focus rectangle is drawn there (a side can be hidden by the box, so at least one must show),
  // so a rectangle at any other distance would miss them.
  const middles = await Promise.all([{ x: halfW, y: 0 }, { x: -halfW, y: 0 }, { x: 0, y: halfH }, { x: 0, y: -halfH }].map((m) => screenPointAtWorld(page, toWorld(cam, { ...m, z: -0.5 }))))
  const shows = () => Promise.all(middles.map((m) => colourPixelNear(page, m, ACTIVE_RGB, 4, LINE_TOLERANCE)))
  await expect.poll(async () => (await shows()).some(Boolean)).toBe(true)
})

test('Set from view moves a camera in one undo step', async ({ page }) => {
  await stageScene(page)
  const before = await placed(page)
  await press(page, 'Set from view')
  await expect.poll(async () => (await storedCamera(page))?.transform.position.z).not.toBe(before.position.z)
  await press(page, 'Undo')
  await expect(field(page, 'Position Z')).toHaveValue(String(before.position.z))
})
