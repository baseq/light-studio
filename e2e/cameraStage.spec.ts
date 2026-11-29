import { type Page } from '@playwright/test'
import { cameraEv100, shutterSeconds } from '../src/core/optics/exposure.js'
import { deliveryFrame } from '../src/core/optics/frame.js'
import { horizontalFovDeg } from '../src/core/optics/lens.js'
import {
  test,
  expect,
  activate,
  dragWithoutHover,
  editorState,
  framesRenderedDuring,
  holdAt,
  holdDrag,
  holdCount,
  openSceneDocument,
  pagePixels,
  readStoredScene,
  savedToStorage,
  sceneNodes,
  settled,
  tapAt,
  type PageRect,
} from './helpers.js'
import { dofScene, lookRotation, type SceneBuilder } from './dofScenes.js'

// M3 Task 6: the Camera stage's layout (`?layout=new`): the camera view large with the editor (Plan or 3D) inset at the bottom left, "Swap
// views", the camera grid (owner C1-9) and the camera chosen for the view (owner C1-11).

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
type Tile = { cameraId: string; rect: PageRect; gate: PageRect }
type Views = { editor: PageRect | null; camera: PageRect | null; gate: PageRect | null; arrangement: string | null; pixelRatio: number; inset: 'editor' | 'camera' | null; cameraId: string | null; tiles: Tile[] | null }

/** Calls a method of the browser hook (`/?e2e`) with arguments. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
const views = (page: Page) => call<Views>(page, 'viewRects')
const stageRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name, exact: true })
const viewRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name, exact: true })
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Settings', exact: true })
const swapButton = (page: Page) => page.getByRole('button', { name: 'Swap views', exact: true })
const positionOf = async (page: Page, name: string) => (await sceneNodes(page)).find((n) => n.name === name)!.position

/** Opens a scene document in the new layout: written to storage (as the classic tests do), then the app reloaded with `?layout=new`. */
async function openNew(page: Page, s: SceneBuilder): Promise<void> {
  await openSceneDocument(page, s.doc)
  await page.goto('/?e2e&layout=new')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await settled(page)
}

/** Enters the Camera stage and waits for the inset layout's first frame. */
async function cameraStage(page: Page): Promise<Views> {
  await activate(page, stageRadio(page, 'Camera'))
  await expect.poll(async () => (await views(page)).arrangement).toBe('inset')
  await settled(page)
  return views(page)
}

/** Swaps the views and waits until a frame drew them swapped. */
async function swap(page: Page, small: 'editor' | 'camera'): Promise<Views> {
  await activate(page, swapButton(page))
  await expect.poll(async () => (await views(page)).inset).toBe(small)
  await settled(page)
  return views(page)
}

/** A camera node for a scene document (as dofScene makes them), looking from `at` toward `lookAt`. */
function addCamera(s: SceneBuilder, id: string, name: string, at: World, lookAt: World, sensor = { width: 36, height: 24 }) {
  s.doc.nodes[id] = {
    id, parentId: null, visible: true, kind: 'camera', name, transform: { position: at, rotation: lookRotation(at, lookAt), scale: { x: 1, y: 1, z: 1 } },
    sensorPreset: sensor.width === 36 ? 'full-frame' : 'custom', sensorWidth: sensor.width, sensorHeight: sensor.height, focalLength: 50, fNumber: 16, focusDistance: 6,
    iso: 100, shutterAngle: 180, frameRate: 24, ndStops: 0, frameGuide: 'gate', target: null,
  }
  s.doc.nodeOrder.push(id)
}

/** The camera node of a scene document. */
const cameraOf = (s: SceneBuilder, id = 'camera') => s.doc.nodes[id] as Record<string, unknown>

/** The camera's f-number, 180 degrees at 24 fps, ISO 100, with the ND that makes its EV100 exactly `ev`. */
function exposeAt(s: SceneBuilder, ev: number, id = 'camera') {
  const n = cameraOf(s, id).fNumber as number
  const nd = ev - cameraEv100(n, shutterSeconds(180, 24), 100, 0)
  expect(nd).toBeGreaterThanOrEqual(0)
  Object.assign(cameraOf(s, id), { iso: 100, shutterAngle: 180, frameRate: 24, ndStops: nd })
}

/**
 * A white marker square facing a camera at `from` (looking straight along -Z at height 1.5, 50 mm, `sensor`), 6 m away, on the bottom edge
 * of the camera's 2.39:1 delivery frame (from src/core/optics; the bottom edge, as the top bar may cover a top tile's top edge on a short
 * screen). Returns where it is.
 */
function markerFor(s: SceneBuilder, from: World, sensor: { width: number; height: number }, size = 0.03): World {
  const dist = 6
  const f = deliveryFrame(sensor.width, sensor.height, '2.39:1')
  const halfW = (dist * sensor.width) / (2 * 50)
  const halfH = (dist * sensor.height) / (2 * 50)
  const at = { x: from.x, y: 1.5 - (1 - 2 * f.y) * halfH, z: from.z - dist }
  s.prop('plane', at, { x: size * halfW, y: size * halfW, z: 1 }, '#ffffff')
  // Below the horizon the ground is behind it: no shadow of its own there, which would count as marker pixels.
  const id = s.doc.nodeOrder.at(-1)!
  Object.assign(s.doc.nodes[id] as Record<string, unknown>, { castShadow: false })
  return at
}

/** The centroid (page CSS px) of the pixels around `want` that differ clearly from the background there (black sky), from a screenshot. */
async function markerCentroid(page: Page, want: Point): Promise<Point> {
  const px = await pagePixels(page, { x: want.x - 15, y: want.y - 15, width: 30, height: 30 })
  const ratio = px.width / 30
  const bg = [px.data[0]!, px.data[1]!, px.data[2]!]
  let sx = 0
  let sy = 0
  let count = 0
  for (let j = 0; j < px.height; j++)
    for (let i = 0; i < px.width; i++) {
      const k = (j * px.width + i) * 4
      if (Math.abs(px.data[k]! - bg[0]!) + Math.abs(px.data[k + 1]! - bg[1]!) + Math.abs(px.data[k + 2]! - bg[2]!) > 90) {
        sx += i
        sy += j
        count++
      }
    }
  expect(count, 'marker pixels').toBeGreaterThan(4 * ratio * ratio)
  return { x: Math.round(want.x - 15) + (sx / count + 0.5) / ratio, y: Math.round(want.y - 15) + (sy / count + 0.5) / ratio }
}

/**
 * Sets a camera's frame guide in its drawer (opened from its grid tile, or the Camera stage's drawer handle when nothing is selected), then
 * tucks the drawer away.
 */
async function setGuide(page: Page, cameraName: string, label: 'Whole gate' | '2.39:1') {
  const tile = page.getByRole('button', { name: `Select ${cameraName}`, exact: true })
  if (await tile.count()) await activate(page, tile)
  else if (!(await drawer(page).count())) await activate(page, page.getByRole('button', { name: 'Camera settings', exact: true }))
  await expect(drawer(page)).toBeVisible()
  await drawer(page).getByLabel('Frame guide', { exact: true }).selectOption({ label })
  await activate(page, page.getByRole('button', { name: 'Tuck settings away', exact: true }))
  await expect(drawer(page)).toHaveCount(0)
  await settled(page)
}

/** The guide's delivery frame's bottom edge, in a tile (by its camera) or the single camera view: the marker must be on it within 1.5 px. */
async function guideEdge(page: Page, cameraId: string | null): Promise<number> {
  const scope = cameraId ? page.locator(`[data-testid="tile-guides"][data-camera-id="${cameraId}"]`) : page.getByTestId('frame-guides')
  const b = (await scope.getByTestId('frame-guide-delivery').boundingBox())!
  return b.y + b.height
}

/**
 * A press held still for 700 ms (more than a hold's 400 ms) and lifted: a finger on touch projects (through the DevTools protocol), a
 * right-click on desktop (which stands for a hold there). Unlike `holdAt` it does not wait for the app to take the hold: where none should
 * happen, none does.
 */
async function holdStill(page: Page, p: Point): Promise<void> {
  if (test.info().project.name === 'desktop') return page.mouse.click(p.x, p.y, { button: 'right' })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] })
  const start = Date.now()
  await expect.poll(() => Date.now() - start >= 700, { intervals: [50] }).toBe(true)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

/** The page's canvas box. */
const canvasBox = async (page: Page) => (await page.locator('canvas').boundingBox())!

test('the Camera stage opens with the camera view large and the editor inset at the bottom left (30% wide, 16 px in); Swap views exchanges them; idle renders nothing', async ({ page }) => {
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 35, fNumber: 16, focusDistance: 4.5 })
  s.prop('box', { x: 0, y: 0.4, z: 0 }, { x: 0.8, y: 0.8, z: 0.8 }, '#ffffff')
  await openNew(page, s)
  const c = await canvasBox(page)
  const v = await cameraStage(page)
  expect(v.inset).toBe('editor')
  for (const [k, want] of Object.entries({ x: c.x, y: c.y, width: c.width, height: c.height })) expect(Math.abs(v.camera![k as 'x'] - want), `camera ${k}`).toBeLessThanOrEqual(0.5)
  const want = { x: c.x + 16, y: c.y + c.height - 16 - 0.3 * c.height, width: 0.3 * c.width, height: 0.3 * c.height }
  for (const [k, w] of Object.entries(want)) expect(Math.abs(v.editor![k as 'x'] - w), `editor ${k}`).toBeLessThanOrEqual(0.5)
  expect(v.gate).not.toBeNull()
  // Swap views: 44 px, on the inset's top right corner.
  const b = (await swapButton(page).boundingBox())!
  expect(b.width).toBeGreaterThanOrEqual(44 - 0.5)
  expect(b.height).toBeGreaterThanOrEqual(44 - 0.5)
  expect(b.x + b.width).toBeLessThanOrEqual(v.editor!.x + v.editor!.width + 0.5)
  expect(b.x + b.width).toBeGreaterThan(v.editor!.x + v.editor!.width - 60)
  expect(b.y).toBeGreaterThanOrEqual(v.editor!.y - 0.5)
  expect(b.y).toBeLessThan(v.editor!.y + 20)
  expect(await framesRenderedDuring(page)).toBe(0)
  const w = await swap(page, 'camera')
  for (const [k, x] of Object.entries({ x: c.x, y: c.y, width: c.width, height: c.height })) expect(Math.abs(w.editor![k as 'x'] - x), `editor ${k}`).toBeLessThanOrEqual(0.5)
  for (const [k, x] of Object.entries(want)) expect(Math.abs(w.camera![k as 'x'] - x), `camera ${k}`).toBeLessThanOrEqual(0.5)
  // The gate is inside the small camera view; Swap views and Close camera view on its top right, side by side.
  expect(w.gate!.x).toBeGreaterThanOrEqual(w.camera!.x - 0.5)
  expect(w.gate!.y + w.gate!.height).toBeLessThanOrEqual(w.camera!.y + w.camera!.height + 0.5)
  const close = (await page.getByRole('button', { name: 'Close camera view', exact: true }).boundingBox())!
  const sb = (await swapButton(page).boundingBox())!
  expect(close.x + close.width).toBeLessThanOrEqual(sb.x)
  expect(close.y).toBeGreaterThanOrEqual(w.camera!.y)
  expect(await framesRenderedDuring(page)).toBe(0)
  await swap(page, 'editor')
})

test('Close camera view is for now: Set, then Camera again, shows the inset again (ruling R6-4); an explicit Editor view from the ring is remembered', async ({ page }) => {
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 35, fNumber: 16, focusDistance: 4.5 })
  await openNew(page, s)
  await cameraStage(page)
  await activate(page, page.getByRole('button', { name: 'Close camera view', exact: true }))
  await expect.poll(async () => (await views(page)).camera).toBeNull()
  await activate(page, stageRadio(page, 'Set'))
  await activate(page, stageRadio(page, 'Camera'))
  await expect.poll(async () => (await views(page)).arrangement).toBe('inset')
  expect((await views(page)).inset).toBe('editor')
  await expect(swapButton(page)).toBeVisible()
  // Editor view chosen on the Camera ring: a choice, kept for the stage.
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await activate(page, page.getByRole('menu', { name: 'Add', exact: true }).getByRole('menuitemcheckbox', { name: 'Editor view', exact: true }))
  await expect.poll(async () => (await views(page)).camera).toBeNull()
  await activate(page, stageRadio(page, 'Set'))
  await activate(page, stageRadio(page, 'Camera'))
  await settled(page)
  expect((await views(page)).camera).toBeNull()
})

test('the guides follow the camera view, large and as the inset: a marker on the delivery frame’s edge lands on the guide’s edge in the picture', async ({ page }) => {
  const s = dofScene({ x: 0, y: 1.5, z: 6 }, { x: 0, y: 1.5, z: 0 }, { focalLength: 50, fNumber: 16, focusDistance: 6 }, { x: 0, y: 4, z: 20 })
  exposeAt(s, 14)
  const at = markerFor(s, { x: 0, y: 1.5, z: 6 }, { width: 36, height: 24 }, 0.04)
  await openNew(page, s)
  await cameraStage(page)
  for (const small of ['editor', 'camera'] as const) {
    if (small === 'camera') await swap(page, 'camera')
    await setGuide(page, 'Camera 1', 'Whole gate')
    const p = (await call<Point>(page, 'cameraScreenPointAtWorld', at))!
    const centroid = await markerCentroid(page, p)
    await setGuide(page, 'Camera 1', '2.39:1')
    const edge = await guideEdge(page, null)
    test.info().annotations.push({ type: 'edge', description: `${small} small: marker ${centroid.y.toFixed(2)}, guide ${edge.toFixed(2)}` })
    expect(Math.abs(centroid.y - edge)).toBeLessThanOrEqual(1.5)
    // Everything drawn for the camera view is inside it.
    const v = await views(page)
    const box = (await page.getByTestId('frame-guide-delivery').boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(v.camera!.x - 0.5)
    expect(box.x + box.width).toBeLessThanOrEqual(v.camera!.x + v.camera!.width + 0.5)
    expect(await framesRenderedDuring(page)).toBe(0)
  }
})

test('the editor is fully editable in the inset: a plan drag and a 3D gizmo drag there move the box, and the camera view shows it; a tap or hold in the camera view does nothing', async ({ page }) => {
  // The camera looks at a white box on the 18% ground under the sun (high, to the side: its plan symbol is clear of the box's).
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 35, fNumber: 16, focusDistance: 4.5 }, { x: 4, y: 8, z: 6 })
  exposeAt(s, 15)
  s.prop('box', { x: 0, y: 0.4, z: 0 }, { x: 0.8, y: 0.8, z: 0.8 }, '#ffffff')
  await openNew(page, s)
  await cameraStage(page)
  const box = (await sceneNodes(page)).find((n) => n.kind === 'prop')!
  const before = (await call<Point>(page, 'cameraScreenPointAtWorld', { x: 0, y: 0.4, z: 0 }))!
  const bright = async (p: Point) => {
    const px = await pagePixels(page, { x: p.x - 2, y: p.y - 2, width: 4, height: 4 })
    let m = 0
    for (let i = 0; i < px.data.length; i += 4) m += Math.max(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!)
    return m / (px.data.length / 4)
  }
  const lit = await bright(before)

  // A tap on the box in the camera view selects nothing; a hold there opens no ring.
  await tapAt(page, before)
  await settled(page)
  expect((await editorState(page)).selectedId).toBeNull()
  const holds = await holdCount(page)
  await holdStill(page, before)
  await settled(page)
  expect(await holdCount(page)).toBe(holds)
  await expect(page.getByRole('menu', { name: 'Add', exact: true })).toHaveCount(0)
  await expect(page.getByRole('menu', { name: 'Box 1', exact: true })).toHaveCount(0)

  // In the plan, in the inset: drag the box 40 px right.
  await activate(page, viewRadio(page, 'Plan'))
  await settled(page)
  const from = await call<Point>(page, 'planPointAtWorld', { x: 0, y: 0, z: 0 })
  const ed = (await views(page)).editor!
  expect(from.x).toBeGreaterThan(ed.x)
  expect(from.x).toBeLessThan(ed.x + ed.width)
  expect(from.y).toBeGreaterThan(ed.y)
  expect(from.y).toBeLessThan(ed.y + ed.height)
  await dragWithoutHover(page, from, { x: from.x + 40, y: from.y })
  await expect.poll(async () => (await positionOf(page, box.name)).x).toBeGreaterThan(0.1)
  // The camera view shows it: where the box was is now the darker ground.
  await settled(page)
  expect(await bright(before)).toBeLessThan(lit * 0.8)
  // The plan's side view and distance labels are not shown in the small inset.
  await expect(page.getByTestId('drag-distance')).toHaveCount(0)
  expect((await editorState(page)).selectedId).toBe(box.id)
  await expect(page.getByLabel('Side view', { exact: true })).toHaveCount(0)

  // In 3D, in the inset: the box is selected (drawer open); drag the gizmo's X handle.
  await activate(page, viewRadio(page, '3D'))
  await settled(page)
  const x0 = (await positionOf(page, box.name)).x
  const handle = await call<Point | null>(page, 'gizmoHandlePoint', box.id, 'X')
  const axis = await call<Point>(page, 'screenAxisOf', box.id, 'x')
  expect(handle).not.toBeNull()
  expect(handle!.x).toBeGreaterThan(ed.x)
  expect(handle!.y).toBeGreaterThan(ed.y)
  await dragWithoutHover(page, handle!, { x: handle!.x + axis.x * 30, y: handle!.y + axis.y * 30 })
  await expect.poll(async () => (await positionOf(page, box.name)).x).not.toBeCloseTo(x0, 3)
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

test('a hold in the editor inset opens its ring there; the plan pans in the inset', async ({ page }) => {
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 35, fNumber: 16, focusDistance: 4.5 })
  await openNew(page, s)
  const v = await cameraStage(page)
  const e = v.editor!
  const mid = { x: e.x + e.width / 2, y: e.y + e.height / 2 }
  await holdAt(page, mid)
  const menu = page.getByRole('menu', { name: 'Add', exact: true })
  await expect(menu).toBeVisible()
  // Centred on the finger (the ring fits there in the visible scene).
  const r = (await menu.boundingBox())!
  expect(Math.abs(r.x + r.width / 2 - mid.x)).toBeLessThanOrEqual(2)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  // A one-finger drag on empty floor in the plan inset pans it.
  await activate(page, viewRadio(page, 'Plan'))
  await settled(page)
  const before = await call<{ centre: { x: number; z: number } }>(page, 'planZoom')
  await dragWithoutHover(page, { x: e.x + 40, y: e.y + 40 }, { x: e.x + 100, y: e.y + 40 })
  await expect.poll(async () => (await call<{ centre: { x: number; z: number } }>(page, 'planZoom')).centre.x).toBeLessThan(before.centre.x - 0.01)
})

test('the camera grid: 3 cameras show 3 tiles; tapping tile 2 selects camera 2 without changing the saved active camera; each tile’s guides line up with its pixels; the small inset shows the chosen camera', async ({ page }) => {
  // Three cameras 10 m apart, each looking at its own marker 6 m ahead; the third has a 16:9 sensor (a tile keeps its camera's aspect).
  const s = dofScene({ x: -10, y: 1.5, z: 6 }, { x: -10, y: 1.5, z: 0 }, { focalLength: 50, fNumber: 16, focusDistance: 6 }, { x: 0, y: 4, z: 20 })
  exposeAt(s, 14)
  addCamera(s, 'cam2', 'Camera 2', { x: 0, y: 1.5, z: 6 }, { x: 0, y: 1.5, z: 0 })
  addCamera(s, 'cam3', 'Camera 3', { x: 10, y: 1.5, z: 6 }, { x: 10, y: 1.5, z: 0 }, { width: 32, height: 18 })
  exposeAt(s, 14, 'cam2')
  exposeAt(s, 14, 'cam3')
  const markers = {
    camera: markerFor(s, { x: -10, y: 1.5, z: 6 }, { width: 36, height: 24 }, 0.04),
    cam2: markerFor(s, { x: 0, y: 1.5, z: 6 }, { width: 36, height: 24 }, 0.04),
    cam3: markerFor(s, { x: 10, y: 1.5, z: 6 }, { width: 32, height: 18 }, 0.04),
  }
  await openNew(page, s)
  const saved = JSON.parse(await readStoredScene(page)).activeCameraId
  expect(saved).toBe('camera')
  // In the Camera stage the grid is the large view, the editor inset over it; the camera layout shows it alone.
  let v = await cameraStage(page)
  expect(v.tiles!.map((t) => t.cameraId)).toEqual(['camera', 'cam2', 'cam3'])
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await activate(page, page.getByRole('menu', { name: 'Add', exact: true }).getByRole('menuitemcheckbox', { name: 'Camera view', exact: true }))
  await expect.poll(async () => (await views(page)).editor).toBeNull()
  await settled(page)
  v = await views(page)
  expect(v.tiles).toHaveLength(3)
  expect(v.gate).toBeNull()
  // 2 x 2: three tiles, each with a gate of its camera's aspect inside its cell.
  const [t1, t2, t3] = v.tiles!
  expect(Math.abs(t1!.rect.y - t2!.rect.y)).toBeLessThanOrEqual(0.5)
  expect(t3!.rect.y).toBeGreaterThan(t1!.rect.y + t1!.rect.height - 1)
  expect(Math.abs(t1!.gate.width / t1!.gate.height - 1.5)).toBeLessThan(0.01)
  expect(Math.abs(t3!.gate.width / t3!.gate.height - 16 / 9)).toBeLessThan(0.01)
  expect(await framesRenderedDuring(page)).toBe(0)
  // Each tile's marker, measured with the whole gate as the guide, then against its 2.39:1 guide's edge.
  const centroids: Record<string, Point> = {}
  for (const id of ['camera', 'cam2', 'cam3'] as const) {
    const p = (await call<Point | null>(page, 'cameraScreenPointAtWorld', markers[id], id))!
    const t = v.tiles!.find((x) => x.cameraId === id)!
    expect(p.x).toBeGreaterThan(t.gate.x)
    expect(p.x).toBeLessThan(t.gate.x + t.gate.width)
    centroids[id] = await markerCentroid(page, p)
  }
  for (const name of ['Camera 1', 'Camera 2', 'Camera 3']) await setGuide(page, name, '2.39:1')
  for (const id of ['camera', 'cam2', 'cam3']) {
    const edge = await guideEdge(page, id)
    test.info().annotations.push({ type: 'tile edge', description: `${id}: marker ${centroids[id]!.y.toFixed(2)}, guide ${edge.toFixed(2)}` })
    expect(Math.abs(centroids[id]!.y - edge)).toBeLessThanOrEqual(1.5)
  }
  // Tapping tile 2 selects camera 2 and opens its drawer; its tile is outlined; the saved active camera stays; the scene is not changed.
  await savedToStorage(page)
  const stored = await readStoredScene(page)
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await activate(page, page.getByRole('button', { name: 'Select Camera 2', exact: true }))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe('cam2')
  await expect(drawer(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Select Camera 2', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.getByRole('button', { name: 'Select Camera 2', exact: true }).evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px')
  expect(await call<string | null>(page, 'activeCameraId')).toBe('camera')
  expect(JSON.parse(await readStoredScene(page)).activeCameraId).toBe('camera')
  await settled(page)
  expect(await readStoredScene(page)).toBe(stored)
  // Back to the inset, swapped: the small camera view shows the selected camera, not a grid.
  await activate(page, page.getByRole('button', { name: 'Tuck settings away', exact: true }))
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await activate(page, page.getByRole('menu', { name: 'Add', exact: true }).getByRole('menuitemcheckbox', { name: 'Inset view', exact: true }))
  await expect.poll(async () => (await views(page)).tiles?.length ?? 0).toBe(3)
  await swap(page, 'camera')
  v = await views(page)
  expect(v.tiles).toBeNull()
  expect(v.cameraId).toBe('cam2')
  // Nothing selected: the first camera added.
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await expect.poll(async () => (await views(page)).cameraId).toBe('camera')
  expect(JSON.parse(await readStoredScene(page)).activeCameraId).toBe('camera')
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

test('in the inset, the camera view’s brightness equals the editor view’s at the same EV, and its field of view is the lens’s', async ({ page }) => {
  // The 18% ground in the sun; two white squares at 0.4 of the half width either side of the centre, 4 m away.
  const distance = 4
  const sensor = { width: 36, height: 24 }
  const halfWidth = (distance * sensor.width) / (2 * 50)
  const halfHeight = (distance * sensor.height) / (2 * 50)
  const lift = 0.3 * halfHeight
  // The sun high in front: it lights the squares' faces toward the camera, and the ground.
  const s = dofScene({ x: 0, y: 1.5, z: distance }, { x: 0, y: 1.5, z: 0 }, { focalLength: 50, fNumber: 16, focusDistance: distance }, { x: 3, y: 8, z: 10 })
  exposeAt(s, 14)
  for (const side of [-1, 1]) s.prop('plane', { x: side * 0.4 * halfWidth, y: 1.5 + lift, z: 0 }, { x: 0.04 * halfWidth, y: 0.04 * halfWidth, z: 1 }, '#ffffff')
  await openNew(page, s)
  const v = await cameraStage(page)
  const gate = v.gate!
  // Field of view: the squares' centroids across the gate (as camera.spec measures it in the classic layout).
  const rowFraction = 0.5 - lift / (2 * halfHeight)
  const left = Math.round(gate.x + 3)
  const band = { x: left, y: gate.y + gate.height * (rowFraction - 0.04), width: Math.floor(gate.x + gate.width - 3) - left, height: gate.height * 0.08 }
  expect(band.y + band.height).toBeLessThan(v.editor!.y)
  const px = await pagePixels(page, band)
  const sum = [0, 0]
  const weight = [0, 0]
  for (let y = 0; y < px.height; y++)
    for (let x = 0; x < px.width; x++) {
      const i = (y * px.width + x) * 4
      const w = Math.max(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!) > 200 ? 1 : 0
      const side = x < px.width / 2 ? 0 : 1
      sum[side]! += w * (left - gate.x + ((x + 0.5) * band.width) / px.width)
      weight[side]! += w
    }
  expect(weight[0]).toBeGreaterThan(4)
  expect(weight[1]).toBeGreaterThan(4)
  const measured = [sum[0]! / weight[0]! / gate.width, sum[1]! / weight[1]! / gate.width]
  test.info().annotations.push({ type: 'fov', description: `markers at ${measured.map((m) => m.toFixed(4)).join(' and ')} (0.3 and 0.7)` })
  expect(Math.abs(measured[0]! - 0.3)).toBeLessThan(0.01)
  expect(Math.abs(measured[1]! - 0.7)).toBeLessThan(0.01)
  const fov = (2 * Math.atan((0.8 * halfWidth) / (measured[1]! - measured[0]!) / 2 / distance) * 180) / Math.PI
  expect(fov / horizontalFovDeg(sensor.width, 50)).toBeCloseTo(1, 2)
  // Brightness: a sunlit ground point in the middle of a grid cell, in view of the camera (8.5 m ahead of it), in the 3D editor inset (Lit,
  // viewer EV 14) and the camera view (EV 14).
  const ground = { x: 0.5, y: 0, z: -4.5 }
  const displayAt = async (p: Point) => {
    const d = await pagePixels(page, { x: Math.round(p.x) - 2, y: Math.round(p.y) - 2, width: 5, height: 5 })
    const median = (k: number) => {
      const vals: number[] = []
      for (let i = k; i < d.data.length; i += 4) vals.push(d.data[i]!)
      vals.sort((a, b) => a - b)
      return vals[Math.floor(vals.length / 2)]!
    }
    return [median(0), median(1), median(2)]
  }
  const editorPoint = await call<Point>(page, 'screenPointAt', ground)
  expect(editorPoint.x).toBeGreaterThan(v.editor!.x)
  expect(editorPoint.y).toBeGreaterThan(v.editor!.y)
  const editor = await displayAt(editorPoint)
  const camera = await displayAt((await call<Point>(page, 'cameraScreenPointAtWorld', ground))!)
  test.info().annotations.push({ type: 'mid grey', description: `editor ${editor} camera ${camera}` })
  expect(Math.max(...camera)).toBeGreaterThan(20)
  expect(Math.max(...camera)).toBeLessThan(235)
  expect(editor.every((x, k) => Math.abs(x - camera[k]!) <= 2), `${editor} vs ${camera}`).toBe(true)
})

test('frame time of a 4-camera grid with the editor inset: one rendered frame after a change, and an orbit frame of the inset editor (reported)', async ({ page }, testInfo) => {
  const s = dofScene({ x: -3, y: 1.6, z: 5 }, { x: 0, y: 0.5, z: 0 }, { focalLength: 35, fNumber: 2.8, focusDistance: 5 })
  s.prop('box', { x: 0, y: 0.5, z: 0 }, { x: 1, y: 1, z: 1 }, '#d0d0d0')
  s.prop('sphere', { x: 1.2, y: 0.4, z: 0.6 }, { x: 0.8, y: 0.8, z: 0.8 }, '#a04040')
  addCamera(s, 'cam2', 'Camera 2', { x: 3, y: 1.6, z: 5 }, { x: 0, y: 0.5, z: 0 })
  addCamera(s, 'cam3', 'Camera 3', { x: -4, y: 2, z: -3 }, { x: 0, y: 0.5, z: 0 })
  addCamera(s, 'cam4', 'Camera 4', { x: 4, y: 1.2, z: -3 }, { x: 0, y: 0.5, z: 0 })
  await openNew(page, s)
  const v = await cameraStage(page)
  expect(v.tiles).toHaveLength(4)
  expect(await framesRenderedDuring(page)).toBe(0)
  const median = (t: number[]) => [...t].sort((a, b) => a - b)[Math.floor(t.length / 2)]!
  const full = await call<number[]>(page, 'timeFrames', 15, false, true)
  const orbit = await call<number[]>(page, 'timeFrames', 15, true)
  const stats = await call<{ sceneRendersLastFrame: number; cameraRendersLastFrame: number }>(page, 'viewStats')
  // The orbit frame presents every tile's kept image: one scene render, the editor's.
  expect(stats.cameraRendersLastFrame).toBe(0)
  expect(stats.sceneRendersLastFrame).toBe(1)
  const text = `4-tile grid on ${testInfo.project.name}: frame after a change median ${median(full).toFixed(2)} ms, orbit frame median ${median(orbit).toFixed(2)} ms`
  testInfo.annotations.push({ type: 'grid-frame-ms', description: text })
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

test('a hold or right-click on a grid tile opens nothing and selects nothing; a finger that moves before the hold time in the editor inset pans the plan and opens no ring (review M3)', async ({ page }) => {
  const s = dofScene({ x: -2, y: 1.6, z: 5 }, { x: 0, y: 0.5, z: 0 }, { focalLength: 35, fNumber: 16, focusDistance: 5 })
  s.prop('box', { x: 0, y: 0.5, z: 0 }, { x: 1, y: 1, z: 1 }, '#d0d0d0')
  addCamera(s, 'cam2', 'Camera 2', { x: 2, y: 1.6, z: 5 }, { x: 0, y: 0.5, z: 0 })
  await openNew(page, s)
  const v = await cameraStage(page)
  expect(v.tiles).toHaveLength(2)
  const t = v.tiles![1]!.rect
  const holds = await holdCount(page)
  await holdStill(page, { x: t.x + t.width / 2, y: t.y + t.height / 2 })
  await settled(page)
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect((await editorState(page)).selectedId).toBeNull()
  expect(await holdCount(page)).toBe(holds)

  // In the plan inset: a finger that moves 40 px within the first moments, then rests well past the hold time, pans and opens no ring.
  await activate(page, viewRadio(page, 'Plan'))
  await settled(page)
  const e = (await views(page)).editor!
  const before = await call<{ centre: { x: number; z: number } }>(page, 'planZoom')
  const from = { x: e.x + 40, y: e.y + e.height - 40 }
  const drag = await holdDrag(page, from)
  for (let i = 1; i <= 4; i++) await drag.moveTo({ x: from.x + 10 * i, y: from.y })
  const start = Date.now()
  await expect.poll(() => Date.now() - start >= 700, { intervals: [50] }).toBe(true)
  await drag.release()
  await settled(page)
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await holdCount(page)).toBe(holds)
  expect((await call<{ centre: { x: number; z: number } }>(page, 'planZoom')).centre.x).toBeLessThan(before.centre.x - 0.01)
})
