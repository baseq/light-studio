import { type Page } from '@playwright/test'
import { horizontalFovDeg, verticalFovDeg } from '../src/core/optics/lens.js'
import { releaseSelectedAim, clearStorage, test, expect, activate, ALL_TIERS, cameraScreenPointAtWorld, chooseLayout, closeEnvironment, closeObjects, colourPixelNear, inStage, deselect, displayFrames, fill, framesRenderedDuring, holdDrag, isOn, nodeIdOf, nodeNames, nodeTarget, objectRing, openObjects, pagePixels, press, readStoredScene, reddishNear, rendererMemory, runAtTier, screenPointAtWorld, screenPointOf, selectedName, selectNode, settled, tapAt, tapNode, tierTitle, tuckDrawer, turnToward, viewRects, type PageRect, type ViewRects } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })

/** Expects the object list to mark the camera named `name` as the active camera (opened, looked at, closed again). */
async function expectActiveInList(page: Page, name: string) {
  const list = await openObjects(page)
  await expect(list.getByRole('treeitem', { name, exact: true }).getByRole('img', { name: 'Active camera' })).toBeVisible()
  await closeObjects(page)
}

/** The active camera's helper colour (CAMERA_COLOUR / ACTIVE_CAMERA_COLOUR in src/engine/CameraObject.tsx), as sRGB. */
const ACTIVE_RGB: [number, number, number] = [0xff, 0xb0, 0x2e]

async function fresh(page: Page) {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await clearStorage(page)
  await page.goto('/?e2e')
}

async function addCamera(page: Page) {
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect.poll(() => nodeNames(page)).toContain('Camera 1')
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
  await expectActiveInList(page, 'Camera 1')
  await expect(field(page, 'Focal length value')).toHaveValue('35')
  // Its object ring has no Scale; it arrives aimed, so Rotate is disabled and Release aim offered (aim-lock design, rule 4).
  const items = await objectRing(page, await nodeIdOf(page, 'Camera 1'))
  expect(items.find((i) => i.name === 'Scale')).toBeUndefined()
  expect(items.find((i) => i.name === 'Rotate')).toEqual({ name: 'Rotate', disabled: true })
  expect(items.find((i) => i.name === 'Release aim')).toEqual({ name: 'Release aim', disabled: false })
  await expect(field(page, 'Name')).toHaveValue('Camera 1')
  await expect(field(page, 'Width')).toHaveCount(0)
  await page.keyboard.press('r')
  await expect.poll(() => isOn(page, 'Scale')).toBe(false)
  await press(page, 'Undo') // the camera and its becoming active are one step
  await expect.poll(() => nodeNames(page)).not.toContain('Camera 1')
})

test('a focal length set with the slider is one undo step and survives a reload', async ({ page }) => {
  await fresh(page)
  await addCamera(page)
  const slider = field(page, 'Focal length')
  // An aimed camera's drawer is taller (Release aim and the aimed reason): on the small tablet the slider can be below the fold.
  await slider.scrollIntoViewIfNeeded()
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
  await selectNode(page, 'Camera 1')
  await expect(field(page, 'Focal length value')).toHaveValue(String(set))
  await expectActiveInList(page, 'Camera 1')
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
  // It is not rolled, and, arriving from the Camera ring, it is aimed at the object nearest to it, at its top no higher than 1.6 m (aim-lock
  // design, rule 6): straight ahead of it, tilted down toward it. The toolbar's
  // camera was turned to the point the editor view turned around instead; the ring's aiming replaces that (see aim.spec for aiming).
  expect(cam.rotationDeg.z).toBeCloseTo(0, 2)
  const objects = [
    { name: 'Box 1', x: 0, z: 0 },
    { name: 'Sphere 1', x: 1.2, z: 0 },
  ]
  const nearest = objects.reduce((a, o) => (Math.hypot(o.x - cam.position.x, o.z - cam.position.z) < Math.hypot(a.x - cam.position.x, a.z - cam.position.z) ? o : a))
  const box = (await page.evaluate((id) => (window as unknown as { __lightStudioE2E: { nodeWorldBox(id: string): { min: Vec; max: Vec } | null } }).__lightStudioE2E.nodeWorldBox(id), await nodeIdOf(page, nearest.name)))!
  const middle = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 }
  const target = (await nodeTarget(page, await nodeIdOf(page, 'Camera 1')))!
  expect(target.x).toBeCloseTo(middle.x, 3)
  expect(target.y).toBeCloseTo(Math.min(box.max.y, 1.6), 3)
  expect(target.z).toBeCloseTo(middle.z, 3)
  const ahead = toLocal(cam, target)
  expect(ahead.z).toBeLessThan(0)
  expect(Math.hypot(ahead.x, ahead.y) / -ahead.z).toBeLessThan(0.01)
  expect(cam.rotationDeg.x).toBeLessThan(0) // tilted down toward it
  // The object it is aimed at is inside its field of view: within half the horizontal and half the vertical field of view of -Z (35 mm on
  // a 36 x 24 mm sensor, from the core optics functions).
  const aimedAt = toLocal(cam, middle)
  expect(aimedAt.z).toBeLessThan(0)
  expect((Math.atan2(Math.abs(aimedAt.x), -aimedAt.z) * 180) / Math.PI).toBeLessThan(horizontalFovDeg(36, 35) / 2)
  expect((Math.atan2(Math.abs(aimedAt.y), -aimedAt.z) * 180) / Math.PI).toBeLessThan(verticalFovDeg(24, 35) / 2)
  // The size of the tap target on screen: the page-space bounds of the eight corners of the pickable volume.
  const corners = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) => [PICK.zFront, PICK.zBack].map((z) => ({ x: sx * PICK.x, y: sy * PICK.y, z }))))
  const pts = await Promise.all(corners.map((c) => screenPointAtWorld(page, toWorld(cam, c))))
  const width = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))
  const height = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))
  test.info().annotations.push({ type: 'pick-size', description: `${Math.round(width)} x ${Math.round(height)} px` })
  // The body is 36 to 47 px wide and 58 to 76 px tall on the three projects: its height is a 44 px target, and the camera is also selectable
  // by its hierarchy row, which is at least 44 px tall.
  expect(height).toBeGreaterThanOrEqual(44)
  expect((await (await openObjects(page)).getByRole('treeitem', { name: 'Camera 1', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await closeObjects(page)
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
  await selectNode(page, 'Camera 1')
  await press(page, 'Delete')
  await expect.poll(() => nodeNames(page)).not.toContain('Camera 1')
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect.poll(async () => (await nodeNames(page)).filter((n) => /^Camera \d$/.test(n)).length).toBe(2)
  const third = await placed(page)
  await selectNode(page, 'Camera 2')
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

/**
 * Per-channel tolerance for finding the helper's colour on a thin antialiased line. On a GPU the canvas is multisampled, so a 1-pixel line is
 * blended with what is behind it along its whole length (measured on the Radeon: 235,175,78 for the helper's 255,176,46, a blue difference of 32);
 * 20 held only on the software renderer. The scene has no other warm-coloured surface, and the side-middle check below is what pins the
 * rectangle to the focus distance.
 */
const LINE_TOLERANCE = 40

test('the frustum is drawn: the focus rectangle has its corner at the focus distance, in the helper colour', async ({ page }) => {
  await stageScene(page)
  // Focused at 0.5 m the rectangle is in front of the box (a rectangle behind it would be hidden by it); the camera is tilted, so the points are found with its full rotation.
  await fill(page, 'Focus distance value', '0.5')
  const cam = await placed(page)
  // 35 mm lens on 36 x 24 mm: the focus plane is 0.5 m ahead and its half extents are the sensor over twice the focal length, times the distance.
  const halfW = (0.5 * 36) / (2 * 35)
  const halfH = (0.5 * 24) / (2 * 35)
  // Nothing selected, so the gizmo (drawn at the camera, close to the small rectangle) cannot cover the line; in the Camera stage, where every
  // camera's outline is drawn (in Set and Light only the selected camera's: camera-outlines design).
  await deselect(page)
  await inStage(page, 'camera')
  await chooseLayout(page, 'Editor view') // the editor view alone, as in the Set stage (the Camera stage opens with the camera view large)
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


// ---- Two views on one canvas ----

type Hook = {
  viewStats(): { frames: number; sceneRendersLastFrame: number; shadowPassesLastFrame: number; maxShadowPassesInAFrame: number; shadowPasses: number; cameraImageWidth: number; cameraImageHeight: number }
  canvasBuffer(): { width: number; height: number; cssWidth: number; cssHeight: number; pixelRatio: number }
  programs(): number
  requestFrame(): void
  timeFrames(n: number): number[]
  cameraLuminanceAt(p: { x: number; y: number }): number | null
  luminanceAtWorld(w: Vec): number | null
}
const programs = (page: Page) => page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.programs())
const stats = (page: Page) => page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.viewStats())
const canvasBuffer = (page: Page) => page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.canvasBuffer())

/** Waits until storage has opened and the scene has been entered (entering sets the view, which would undo an earlier press). */
async function entered(page: Page) {
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
}

/** Fills a transform: position in metres and rotation in degrees of the selected node. */
async function place(page: Page, p: Vec, r: Vec = { x: 0, y: 0, z: 0 }) {
  for (const [k, v] of Object.entries(p)) await fill(page, `Position ${k.toUpperCase()}`, String(v))
  await releaseSelectedAim(page) // an aimed node's rotation is its target's (aim-lock design): freed to be turned
  for (const [k, v] of Object.entries(r)) await fill(page, `Rotation ${k.toUpperCase()}`, String(v))
}

/**
 * Waits until both views are sharp: the canvas's buffer is its CSS size times the pixel ratio, the views tile the canvas, and the camera
 * image is the gate's size in device pixels. Returns the rectangles.
 */
async function expectSharp(page: Page): Promise<ViewRects> {
  let last = ''
  await expect
    .poll(
      async () => {
        const b = await canvasBuffer(page)
        const c = (await page.locator('canvas').boundingBox())!
        const r = await viewRects(page)
        const s = await stats(page)
        last = JSON.stringify({ b, c, r, image: [s.cameraImageWidth, s.cameraImageHeight] })
        const views = [r.editor, r.camera].filter((v) => v !== null)
        const tiled = r.arrangement === 'stacked' ? views.reduce((t, v) => t + v.height, 0) : r.arrangement === 'side-by-side' ? views.reduce((t, v) => t + v.width, 0) : null
        return (
          Math.abs(b.cssWidth - c.width) < 0.5 &&
          Math.abs(b.cssHeight - c.height) < 0.5 &&
          Math.abs(b.width - b.cssWidth * b.pixelRatio) < 1 &&
          Math.abs(b.height - b.cssHeight * b.pixelRatio) < 1 &&
          (tiled === null || Math.abs(tiled - (r.arrangement === 'stacked' ? c.height : c.width)) < 1) &&
          (r.gate === null || (s.cameraImageWidth === Math.round(r.gate.width * b.pixelRatio) && s.cameraImageHeight === Math.round(r.gate.height * b.pixelRatio)))
        )
      },
      { timeout: 10_000, message: 'views not sharp: ' + last },
    )
    .toBe(true)
  return viewRects(page)
}

const inside = (p: { x: number; y: number }, r: PageRect, margin = 0) => p.x >= r.x + margin && p.x <= r.x + r.width - margin && p.y >= r.y + margin && p.y <= r.y + r.height - margin

/** A red box at the origin under an overcast sky of 100 lux, a camera aimed at it (as Add places it), nothing selected. */
async function redBoxAndCamera(page: Page) {
  await fresh(page)
  await entered(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Colour', '#ff0000')
  await press(page, 'Environment')
  await activate(page, page.getByRole('radio', { name: 'Overcast sky', exact: true }))
  await expect(page.getByRole('radio', { name: 'Overcast sky', exact: true })).toHaveAttribute('aria-checked', 'true')
  await fill(page, 'Illuminance value', '100')
  await closeEnvironment(page)
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
  await press(page, 'Layout') // the editor view in Layout, lit by the work light; the camera view is always Lit
  await addCamera(page)
  // Looking at the box, as the toolbar's camera did (turned to the point the editor view turns around): one from the Camera ring arrives aimed
  // 1.6 m over it (spec 7.6), which leaves this 1 m box low in the picture.
  await turnToward(page, { x: 0, y: 0.5, z: 0 })
  await deselect(page)
}

test('the three layouts: one view or both, the box in both views where the two cameras put it, both views sharp', async ({ page }) => {
  await redBoxAndCamera(page)
  const box = { x: 0, y: 0.5, z: 0 }
  // Editor: the editor view fills the canvas.
  const canvas = (await page.locator('canvas').boundingBox())!
  let r = await viewRects(page)
  expect(r.camera).toBeNull()
  expect(r.editor!.width).toBeCloseTo(canvas.width, 0)
  expect(r.editor!.height).toBeCloseTo(canvas.height, 0)
  expect(await reddishNear(page, await screenPointAtWorld(page, box))).toBe(true)
  // Split: two halves (stacked below 1024 px, camera on top), the box red in both, each where its own camera puts it.
  r = await chooseLayout(page, 'Split view')
  const { editor, camera, gate } = { editor: r.editor!, camera: r.camera!, gate: r.gate! }
  if (canvas.width >= 1024) {
    expect(r.arrangement).toBe('side-by-side')
    expect(camera.x).toBeCloseTo(editor.x + editor.width, 0)
  } else {
    expect(r.arrangement).toBe('stacked')
    expect(camera.y + camera.height).toBeCloseTo(editor.y, 0)
  }
  expect(Math.abs(gate.width / gate.height - 1.5)).toBeLessThan(2 / Math.min(gate.width, gate.height))
  expect(inside(gate, camera)).toBe(true)
  const inEditor = await screenPointAtWorld(page, box)
  const inCamera = (await cameraScreenPointAtWorld(page, box))!
  expect(inside(inEditor, editor, 5)).toBe(true)
  expect(inside(inCamera, gate, 5)).toBe(true)
  // A new camera aims at what the editor view looks at: the box is near the middle of the picture.
  expect(Math.abs(inCamera.x - (gate.x + gate.width / 2))).toBeLessThan(gate.width * 0.1)
  await expect.poll(() => reddishNear(page, inEditor)).toBe(true)
  await expect.poll(() => reddishNear(page, inCamera)).toBe(true)
  // The bars beside the gate are black.
  const bar = await pagePixels(page, { x: camera.x + 2, y: camera.y + camera.height / 2, width: 4, height: 4 })
  if (gate.x - camera.x > 6) expect(Math.max(...bar.data.filter((_, i) => i % 4 !== 3))).toBeLessThanOrEqual(2)
  await expectSharp(page)
  // Camera: the camera view fills the canvas, no editor view.
  r = await chooseLayout(page, 'Camera view')
  expect(r.editor).toBeNull()
  expect(r.camera!.width).toBeCloseTo(canvas.width, 0)
  const big = (await cameraScreenPointAtWorld(page, box))!
  expect(inside(big, r.gate!, 5)).toBe(true)
  await expect.poll(() => reddishNear(page, big)).toBe(true)
  await expectSharp(page)
  r = await chooseLayout(page, 'Editor view')
  expect(r.camera).toBeNull()
})

test('side by side at 1024 px of viewport width and wider, stacked below', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the window is resized on the desktop project')
  await page.setViewportSize({ width: 1900, height: 1000 })
  await redBoxAndCamera(page)
  let r = await chooseLayout(page, 'Split view')
  const canvas = (await page.locator('canvas').boundingBox())!
  expect(canvas.width).toBeGreaterThanOrEqual(1024)
  expect(r.arrangement).toBe('side-by-side')
  expect(r.editor!.x).toBeCloseTo(canvas.x, 0)
  expect(r.camera!.x).toBeCloseTo(canvas.x + canvas.width / 2, 0)
  await expectSharp(page)
  // The canvas fills the window on the stage screen: below 1024 px of it (the classic screen's 1500 px window less its side panels).
  await page.setViewportSize({ width: 1000, height: 1000 })
  await expect.poll(async () => (await viewRects(page)).arrangement).toBe('stacked')
  r = await viewRects(page)
  expect(r.camera!.y).toBeCloseTo((await page.locator('canvas').boundingBox())!.y, 0)
  await expectSharp(page)
})

/**
 * The camera view's horizontal field of view, measured on screen: two small dark squares, symmetric about the optical axis at 4 m, placed
 * where the lens should put them at 30% and 70% of the gate's width (40% of the half-width either side), found as centroids of bright pixels in
 * a screenshot of the gate: sunlit white squares against the black the camera view shows where nothing is drawn (above the horizon).
 */
// The presets' sizes (SENSOR_PRESETS in src/core/optics/sensors.ts, which the browser tests cannot import), in mm.
for (const lens of [
  { name: '50 mm on full frame', preset: 'full-frame', sensor: { width: 36, height: 24 }, focal: 50 },
  { name: '18 mm on Super 35', preset: 'super-35', sensor: { width: 24.89, height: 18.66 }, focal: 18 },
] as const) {
  for (const tier of ALL_TIERS) test(`the camera view's field of view on screen: ${lens.name}${tierTitle(tier)}`, async ({ page }) => {
    await runAtTier(page, tier)
    const sensor = lens.sensor
    const distance = 4
    // Optics written out: the half-width of the picture at a distance is distance * sensorWidth / (2 * focalLength).
    const halfWidth = (distance * sensor.width) / (2 * lens.focal)
    const halfHeight = (distance * sensor.height) / (2 * lens.focal)
    const offset = 0.4 * halfWidth
    const size = 0.04 * halfWidth
    const lift = 0.3 * halfHeight // above the horizon, against the background
    await fresh(page)
    await entered(page)
    await press(page, 'Add')
    await press(page, 'Sun') // from the south-east: it lights the squares' +Z faces
    for (const side of [-1, 1]) {
      await press(page, 'Add')
      await press(page, 'Plane') // a square facing +Z, toward the camera: no depth to bias its centroid
      await fill(page, 'Colour', '#ffffff')
      // Sized first: a size keeps the bottom where it was (size-in-metres design), then placed with its centre where wanted.
      for (const label of ['Width', 'Height']) await fill(page, label, String(size))
      await place(page, { x: side * offset, y: 1.5 + lift, z: 0 })
    }
    await addCamera(page)
    await page.getByLabel('Sensor', { exact: true }).selectOption(lens.preset)
    await fill(page, 'Focal length value', String(lens.focal))
    await place(page, { x: 0, y: 1.5, z: distance })
    const r = await chooseLayout(page, 'Camera view')
    const gate = r.gate!
    await expect.poll(async () => (await stats(page)).cameraImageWidth).toBe(Math.round(gate.width * r.pixelRatio))
    // Rows around the markers' height: 0.5 - lift / (2 * halfHeight) of the gate's height from the top.
    const rowFraction = 0.5 - lift / (2 * halfHeight)
    // Kept 3 px inside the gate's sides, so a rounded clip cannot take in the page beside the canvas (a white panel would count as bright).
    const left = Math.round(gate.x + 3)
    const band = { x: left, y: gate.y + gate.height * (rowFraction - 0.04), width: Math.floor(gate.x + gate.width - 3) - left, height: gate.height * 0.08 }
    const px = await pagePixels(page, band)
    const sum = [0, 0]
    const weight = [0, 0]
    for (let y = 0; y < px.height; y++) {
      for (let x = 0; x < px.width; x++) {
        const i = (y * px.width + x) * 4
        const v = Math.max(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!)
        const w = v / 255 // black where nothing is drawn, bright on the squares
        const side = x < px.width / 2 ? 0 : 1
        sum[side]! += w * (left - gate.x + ((x + 0.5) * band.width) / px.width) // CSS px from the gate's left edge (screenshots are in device px)
        weight[side]! += w
      }
    }
    expect(weight[0]).toBeGreaterThan(4)
    expect(weight[1]).toBeGreaterThan(4)
    const measured = [sum[0]! / weight[0]! / gate.width, sum[1]! / weight[1]! / gate.width]
    console.log(`${lens.name}: markers at ${measured.map((m) => m.toFixed(4)).join(' and ')} of the gate width (predicted 0.3 and 0.7), gate ${gate.width} x ${gate.height} css px`)
    expect(Math.abs(measured[0]! - 0.3)).toBeLessThan(0.01)
    expect(Math.abs(measured[1]! - 0.7)).toBeLessThan(0.01)
    // The spacing (0.4 of the width) within 1%: a field of view 1% off would move it by that much.
    expect(Math.abs((measured[1]! - measured[0]!) / 0.4 - 1)).toBeLessThan(0.01)
    // And as an angle: the markers' spacing is 2 * offset at 4 m, which the gate's full width must match through the horizontal field of view.
    const fovMeasured = (2 * Math.atan(((2 * offset) / (measured[1]! - measured[0]!) / 2) / distance) * 180) / Math.PI
    expect(fovMeasured / horizontalFovDeg(sensor.width, lens.focal)).toBeCloseTo(1, 2)
  })
}

test('taps and drags in the camera view select nothing, deselect nothing and do not orbit; a drag from the editor view carries on over it', async ({ page }) => {
  await redBoxAndCamera(page)
  const r = await chooseLayout(page, 'Split view')
  const camId = await nodeIdOf(page, 'Camera 1')
  await selectNode(page, 'Camera 1')
  await expect(field(page, 'Name')).toHaveValue('Camera 1')
  // The drawer tucked away (the selection stays), so the camera view is uncovered.
  await tuckDrawer(page)
  // A tap on the box in the camera view: the camera stays selected (no select, no deselect).
  const boxInCamera = (await cameraScreenPointAtWorld(page, { x: 0, y: 0.5, z: 0 }))!
  await tapAt(page, boxInCamera)
  await tapAt(page, { x: r.camera!.x + 10, y: r.camera!.y + r.camera!.height - 10 }) // empty bars (the bottom corner: the top bar floats over the top)
  await page.evaluate(() => new Promise((res) => setTimeout(res, 50))) // the deselect decision waits a task
  await expect.poll(() => selectedName(page)).toBe('Camera 1')
  // A drag across the camera view does not orbit: the editor view's picture of the origin stays put.
  const before = await screenPointAtWorld(page, { x: 0, y: 0, z: 0 })
  const from = { x: r.camera!.x + r.camera!.width * 0.3, y: r.camera!.y + r.camera!.height * 0.5 }
  await dragPage(page, from, { x: from.x + 150, y: from.y + 20 })
  await displayFrames(page, 30)
  const after = await screenPointAtWorld(page, { x: 0, y: 0, z: 0 })
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5)
  // The gizmo is not grabbed from the camera view either: the camera has not moved.
  const camBefore = await screenPointOf(page, camId)
  await dragPage(page, boxInCamera, { x: boxInCamera.x + 60, y: boxInCamera.y })
  const camAfter = await screenPointOf(page, camId)
  expect(Math.hypot(camAfter.x - camBefore.x, camAfter.y - camBefore.y)).toBeLessThan(0.5)
  // A drag from the editor view that ends over the camera view orbits.
  const unorbited = await screenPointAtWorld(page, { x: 1, y: 0, z: 0 })
  const start = { x: r.editor!.x + 40, y: r.editor!.y + r.editor!.height - 30 }
  const end = r.arrangement === 'stacked' ? { x: start.x + 60, y: r.camera!.y + r.camera!.height / 2 } : { x: r.camera!.x + 60, y: start.y - 10 }
  await dragPage(page, start, end)
  // (Not waited to settle: the orbit's damping runs on for many frames, slow under software WebGL.)
  await expect.poll(async () => { const o = await screenPointAtWorld(page, { x: 1, y: 0, z: 0 }); return Math.hypot(o.x - unorbited.x, o.y - unorbited.y) }).toBeGreaterThan(5)
  // In the editor view a tap still selects.
  await chooseLayout(page, 'Split view')
  await tapNode(page, await nodeIdOf(page, 'Box 1'))
  await expect(field(page, 'Name')).toHaveValue('Box 1')
})

/** A real drag (mouse on desktop, touch on tablets) between two page points. */
async function dragPage(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const drag = await holdDrag(page, from)
  for (let i = 1; i <= 10; i++) await drag.moveTo({ x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 })
  await drag.release()
}

test('deleting the active camera while looking through it shows No camera, and Add camera brings one back as the active camera', async ({ page }) => {
  await redBoxAndCamera(page)
  await selectNode(page, 'Camera 1')
  await press(page, 'Look through')
  await expect.poll(() => isOn(page, 'Split view')).toBe(true)
  await chooseLayout(page, 'Camera view')
  await press(page, 'Delete')
  const region = page.getByRole('region', { name: 'Camera view', exact: true })
  await expect(region.getByText('No camera', { exact: true })).toBeVisible()
  // It covers the camera view (the whole canvas in the camera layout).
  const canvas = (await page.locator('canvas').boundingBox())!
  const box = (await region.boundingBox())!
  expect(box.width).toBeCloseTo(canvas.width, 0)
  expect(box.height).toBeCloseTo(canvas.height, 0)
  // The view rectangles are published by the next frame; the overlay above is DOM and can appear before it.
  await expect.poll(async () => (await viewRects(page)).gate).toBeNull()
  await chooseLayout(page, 'Split view')
  await expect(region.getByText('No camera', { exact: true })).toBeVisible()
  const add = region.getByRole('button', { name: 'Add camera', exact: true })
  const addBox = (await add.boundingBox())!
  expect(addBox.width).toBeGreaterThanOrEqual(44)
  expect(addBox.height).toBeGreaterThanOrEqual(44)
  await activate(page, add)
  await expectActiveInList(page, 'Camera 1')
  await expect(region).toHaveCount(0)
  await expect.poll(async () => (await viewRects(page)).gate !== null).toBe(true)
})

test('resizing and turning the device re-measure both views and keep them sharp', async ({ page }) => {
  await redBoxAndCamera(page)
  await chooseLayout(page, 'Split view')
  await settled(page)
  const start = page.viewportSize()!
  const sizes = [
    { width: start.height, height: start.width }, // turned
    { width: start.width, height: start.height }, // and back
    { width: Math.round(start.width * 0.8), height: Math.round(start.height * 0.9) },
  ]
  for (const size of sizes) {
    await page.setViewportSize(size)
    // Read once the views have drawn the new size and stopped: the frame at a new size reallocates the camera view and recomputes its depth
    // of field, which on the software renderer holds the page's main thread for about 2 s alone and over 10 s beside five other workers,
    // so a read during it waited out expectSharp's whole time (and the first frame with depth of field compiles every program).
    await settled(page)
    const r = await expectSharp(page)
    expect(inside(r.gate!, r.camera!)).toBe(true)
    await expect.poll(async () => reddishNear(page, (await cameraScreenPointAtWorld(page, { x: 0, y: 0.5, z: 0 }))!)).toBe(true)
  }
})

test('an idle scene renders no frames in any layout, with a shadow-casting light and a camera', async ({ page }) => {
  await redBoxAndCamera(page)
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await expect(field(page, 'Cast shadows')).toBeChecked()
  for (const layout of ['Split view', 'Camera view', 'Editor view', 'Split view'] as const) {
    await chooseLayout(page, layout)
    await settled(page)
    expect(await framesRenderedDuring(page)).toBe(0)
  }
})

test('split: shadow maps drawn once per frame for both views, both show the shadow; no new programs or GPU resources per frame', async ({ page }, testInfo) => {
  await fresh(page)
  await entered(page)
  await press(page, 'Add')
  await press(page, 'Box') // 1 m, on the floor at the origin
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  // From (2, 2, 0) toward -X and 35 degrees down: the box's shadow falls on the floor at x = -0.5 to -3.
  await place(page, { x: 2, y: 2, z: 0 }, { x: -35, y: 90, z: 0 })
  await addCamera(page)
  await place(page, { x: 0, y: 1.6, z: 5 }, { x: -15, y: 0, z: 0 })
  await deselect(page)
  await chooseLayout(page, 'Split view')
  const shade = { x: -1.5, y: 0, z: 0 }
  type H = { __lightStudioE2E: Hook & { cameraScreenPointAtWorld(w: Vec): { x: number; y: number } | null } }
  const readBoth = () =>
    page.evaluate(async (w) => {
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r))
      const h = (window as unknown as H).__lightStudioE2E
      const p = h.cameraScreenPointAtWorld(w)
      return { editor: h.luminanceAtWorld(w), camera: p ? h.cameraLuminanceAt(p) : null }
    }, shade)
  await settled(page)
  const shadowed = await readBoth()
  const s = await stats(page)
  expect(s.shadowPasses).toBeGreaterThan(0)
  expect(s.maxShadowPassesInAFrame).toBe(1)
  // Both views see the same shadow: switch it off and the same floor point is brighter in both.
  await selectNode(page, 'Fresnel spot 1')
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).not.toBeChecked()
  await deselect(page)
  await settled(page)
  const open = await readBoth()
  if (shadowed.editor !== null && shadowed.camera !== null && open.editor !== null && open.camera !== null) {
    expect(open.editor).toBeGreaterThan(shadowed.editor * 5)
    expect(open.camera).toBeGreaterThan(shadowed.camera * 5)
  } else if (testInfo.project.name === 'desktop') throw new Error('float render targets are required on desktop')
  expect((await stats(page)).maxShadowPassesInAFrame).toBe(1)
  // Thirty frames in split, shadows on: the same programs and the same GPU resources after as before.
  await selectNode(page, 'Fresnel spot 1')
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).toBeChecked()
  await deselect(page)
  await settled(page)
  const programsBefore = await programs(page)
  const memory = await rendererMemory(page)
  const scenesBefore = (await stats(page)).frames
  for (let i = 0; i < 30; i++) await page.evaluate(() => new Promise<void>((r) => { (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.requestFrame(); requestAnimationFrame(() => r()) }))
  await settled(page)
  expect((await stats(page)).frames - scenesBefore).toBeGreaterThanOrEqual(25)
  expect(await programs(page)).toBe(programsBefore)
  expect(await rendererMemory(page)).toEqual(memory)
  expect((await stats(page)).sceneRendersLastFrame).toBe(2)
  // The time of one split frame, CPU and GPU (a one-pixel read waits for the GPU): reported, not asserted.
  const times = await page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.timeFrames(15))
  const sorted = [...times].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]!
  testInfo.annotations.push({ type: 'split-frame-ms', description: `median ${median.toFixed(2)} ms of ${times.length} (min ${sorted[0]!.toFixed(2)}, max ${sorted.at(-1)!.toFixed(2)})` })
  console.log(`split frame on ${testInfo.project.name}: median ${median.toFixed(2)} ms`)
})
