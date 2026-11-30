import { type Page } from '@playwright/test'
import { circleOfConfusion } from '../src/core/optics/lens.js'
import {
  test,
  expect,
  activate,
  cameraScreenPointAtWorld,
  dragWithoutHover,
  editorState,
  fill,
  freshNewLayout,
  holdAt,
  inStage,
  luminanceAtWorld,
  nodeIdNamed,
  noteMissingFloatTargets,
  pagePixels,
  pickOnAddRing,
  readStoredScene,
  savedToStorage,
  sceneNodes,
  setSnap,
  settled,
  tapAt,
  tapEmptyScene,
  viewRects,
} from './helpers.js'

// The M3 acceptance journey (the M3 design's success scene, section 1): a room of three walls drawn in the plan, a table and a chair (boxes)
// and an actor (a cylinder) added by holds and dragged into place there, three lights from the Light ring arriving aimed at the actor (one
// raised in the side view), a white bounce board on the actor's shadow side, and a camera aimed at the actor and focused on it; then the
// Camera stage shows the actor in frame and in focus and the table where the plan put it, and a reload brings everything back. The scene's
// boundaries are the new scene's default (Sound stage), and nothing logs an error.

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
type Floor = { x: number; z: number }

/** Calls a method of the browser hook (`/?e2e`) with arguments. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>

const planPoint = (page: Page, f: Floor, y = 0) => call<Point>(page, 'planPointAtWorld', { x: f.x, y, z: f.z })
const targetOf = (page: Page, id: string) => call<World | null>(page, 'nodeTarget', id)
const worldPositionOf = (page: Page, id: string) => call<World | null>(page, 'worldPositionOf', id)
const worldBox = (page: Page, id: string) => call<{ min: World; max: World } | null>(page, 'nodeWorldBox', id)
const wallOf = (page: Page, id: string) => call<{ start: Floor; end: Floor; height: number; thickness: number } | null>(page, 'wall', id)
const radio = (page: Page, group: 'View' | 'Stage', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const positionOf = async (page: Page, name: string) => (await sceneNodes(page)).find((n) => n.name === name)!.position
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// The set, in metres on the floor (x east, z south). The room is open to the south, where the editor camera looks from.
const ROOM = { sw: { x: -3, z: 2 }, nw: { x: -3, z: -3 }, ne: { x: 3, z: -3 }, se: { x: 3, z: 2 } }
const TABLE = { x: 2.2, z: 1.0 }
const CHAIR = { x: -2.2, z: 1.2 }
const ACTOR = { x: 0, z: 0 }
/** Where each light is held (clear of the others' plan symbols): each is nearer the actor than anything else, and all three are north of it. */
const LIGHTS = [
  { item: 'Large soft box', name: 'Large soft box 1', at: { x: 1.0, z: -1.0 } },
  { item: 'Fresnel spot', name: 'Fresnel spot 1', at: { x: -0.9, z: -1.1 } },
  { item: 'Small LED panel', name: 'Small LED panel 1', at: { x: -0.2, z: -1.7 } },
]
/** The bounce board, south-west of the actor: on its shadow side. */
const BOARD = { x: -0.2, z: 1.5 }
/** The camera is held next to the chair (so it arrives aimed at the chair), dragged here, and then aimed at the actor in the plan. */
const CAMERA = { x: -2.6, z: 0.6 }
/** The actor: a cylinder 0.5 m across and 1.8 m tall. */
const ACTOR_RADIUS = 0.25
const ACTOR_HEIGHT = 1.8
/** A point on the actor's shadow side (facing south-south-west, away from all three lights), at chest height, seen by the editor camera. */
const SHADOW_NORMAL = { x: -0.316, z: 0.949 }
const SHADOW_SIDE = { x: ACTOR.x + SHADOW_NORMAL.x * (ACTOR_RADIUS + 0.002), y: 1.2, z: ACTOR.z + SHADOW_NORMAL.z * (ACTOR_RADIUS + 0.002) }

/** In the plan, with nothing selected (so the drawer is away), a hold at `at` opens the stage's add ring there; `item` is picked on it. */
async function holdAndAdd(page: Page, at: Floor, item: string) {
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await settled(page)
  await holdAt(page, await planPoint(page, at))
  const ring = page.getByRole('menu', { name: 'Add', exact: true })
  await expect(ring).toBeVisible()
  await activate(page, ring.getByRole('menuitem', { name: item, exact: true }))
  await expect(ring).toHaveCount(0)
}

/**
 * Drags an object in the plan from where it stands to `to` (snapping is off, so it lands under the finger), and expects its 3D object to
 * stand where the plan put it: its world position, drawn back into the plan, within 1 px of where the finger lifted.
 */
async function dragInPlan(page: Page, name: string, to: Floor) {
  await settled(page)
  const id = await nodeIdNamed(page, name)
  const from = await positionOf(page, name)
  const lift = await planPoint(page, to)
  await dragWithoutHover(page, await planPoint(page, from), lift)
  await expect.poll(async () => Math.hypot((await positionOf(page, name)).x - to.x, (await positionOf(page, name)).z - to.z)).toBeLessThan(0.05)
  await settled(page)
  const placed = (await worldPositionOf(page, id))!
  expect(distance(await planPoint(page, placed, placed.y), lift), `${name} in the plan`).toBeLessThanOrEqual(1)
}

test('M3 journey: a room, a table, a chair and an actor laid out in the plan; three lights, a bounce board and a camera aimed at the actor; the Camera stage; a reload', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))

  await freshNewLayout(page)
  // The new scene's boundaries are set at creation: the Sound stage, 20 x 20 x 8 m (the default); bounce light is on.
  await savedToStorage(page)
  const created = JSON.parse(await readStoredScene(page)) as { bounds: { width: number; depth: number; height: number }; bounce: boolean }
  expect(created.bounds).toEqual({ width: 20, depth: 20, height: 8 })
  expect(created.bounce).toBe(true)

  // ---- Set, in the plan: three walls ----
  await activate(page, radio(page, 'View', 'Plan'))
  await expect(radio(page, 'View', 'Plan')).toHaveAttribute('aria-checked', 'true')
  await setSnap(page, false)
  await holdAndAdd(page, { x: 0, z: 3 }, 'Wall')
  await expect(page.getByRole('status').filter({ hasText: 'Drawing walls · double-tap to finish' })).toBeVisible()
  await settled(page)
  const corners = [await planPoint(page, ROOM.sw), await planPoint(page, ROOM.nw), await planPoint(page, ROOM.ne), await planPoint(page, ROOM.se)]
  await dragWithoutHover(page, corners[0]!, corners[1]!)
  await expect.poll(async () => (await sceneNodes(page)).filter((n) => n.kind === 'wall').length).toBe(1)
  await tapAt(page, corners[2]!)
  await expect.poll(async () => (await sceneNodes(page)).filter((n) => n.kind === 'wall').length).toBe(2)
  await tapAt(page, corners[3]!)
  await expect.poll(async () => (await sceneNodes(page)).filter((n) => n.kind === 'wall').length).toBe(3)
  // A double-tap on the chain's end finishes it.
  await tapAt(page, corners[3]!)
  await tapAt(page, corners[3]!)
  await expect(page.getByRole('status').filter({ hasText: 'Drawing walls · double-tap to finish' })).toHaveCount(0)
  // Each wall's ends are where the finger pressed and lifted (within 1 px in the plan; 1.5 px on the WebKit project, whose presses land on
  // whole pixels), shared at the corners, and its 3D box stands there.
  const near = test.info().project.use.browserName === 'webkit' ? 1.5 : 1
  const wallIds = await Promise.all(['Wall 1', 'Wall 2', 'Wall 3'].map((n) => nodeIdNamed(page, n)))
  for (const [i, id] of wallIds.entries()) {
    const w = (await wallOf(page, id))!
    expect(distance(await planPoint(page, w.start), corners[i]!), `Wall ${i + 1} start`).toBeLessThanOrEqual(near)
    expect(distance(await planPoint(page, w.end), corners[i + 1]!), `Wall ${i + 1} end`).toBeLessThanOrEqual(near)
    const box = (await worldBox(page, id))!
    const middle = { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2 }
    const drawn = { x: (corners[i]!.x + corners[i + 1]!.x) / 2, y: (corners[i]!.y + corners[i + 1]!.y) / 2 }
    // The box reaches half the thickness past each shared corner: its middle moves by at most that, along the wall.
    expect(distance(await planPoint(page, middle), drawn), `Wall ${i + 1} in 3D`).toBeLessThanOrEqual(1 + 0.05 / (await call<{ metresPerPixel: number }>(page, 'planZoom')).metresPerPixel)
    expect(box.min.y).toBeCloseTo(0, 6)
    expect(box.max.y).toBeCloseTo(2.5, 6)
  }

  // ---- A table, a chair and an actor, by holds, dragged into place ----
  await holdAndAdd(page, { x: 1.6, z: 0.4 }, 'Box')
  await fill(page, 'Name', 'Table')
  await fill(page, 'Colour', '#d02020')
  await holdAndAdd(page, { x: -1.6, z: 1.6 }, 'Box')
  await fill(page, 'Name', 'Chair')
  await holdAndAdd(page, { x: 0.5, z: 0.5 }, 'Cylinder')
  await fill(page, 'Name', 'Actor')
  // An actor's size: 0.5 m across, 1.8 m tall, standing on the floor.
  await fill(page, 'Scale X', '0.5')
  await fill(page, 'Scale Y', String(ACTOR_HEIGHT))
  await fill(page, 'Scale Z', '0.5')
  const actorId = await nodeIdNamed(page, 'Actor')
  const lifted = (await worldBox(page, actorId))!
  await fill(page, 'Position Y', String(Number(await page.getByLabel('Position Y', { exact: true }).inputValue()) - lifted.min.y))
  await expect.poll(async () => (await worldBox(page, actorId))!.min.y).toBeCloseTo(0, 3)
  await tapEmptyScene(page)
  await dragInPlan(page, 'Table', TABLE)
  await dragInPlan(page, 'Chair', CHAIR)
  await dragInPlan(page, 'Actor', ACTOR)
  const actor = await positionOf(page, 'Actor')

  // ---- Light: three lights from the Light ring, each arriving aimed at the actor; one raised in the side view ----
  await inStage(page, 'light')
  await expect(radio(page, 'View', 'Plan')).toHaveAttribute('aria-checked', 'true')
  for (const light of LIGHTS) {
    await holdAndAdd(page, light.at, light.item)
    const id = await nodeIdNamed(page, light.name)
    const t = (await targetOf(page, id))!
    expect(t.x).toBeCloseTo(actor.x, 6)
    expect(t.y).toBe(1.6)
    expect(t.z).toBeCloseTo(actor.z, 6)
  }
  // The Fresnel, selected (a tap on it in the plan), raised 0.5 m in the side view: it stays aimed at the actor.
  const spotId = await nodeIdNamed(page, 'Fresnel spot 1')
  const spotBefore = await positionOf(page, 'Fresnel spot 1')
  await tapAt(page, await planPoint(page, spotBefore))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(spotId)
  const side = page.getByRole('group', { name: 'Side view', exact: true })
  await expect(side).toBeVisible()
  const handle = page.getByRole('slider', { name: 'Height of Fresnel spot 1', exact: true })
  const scale = Number(await side.getAttribute('data-scale'))
  const from = { x: Number(await handle.getAttribute('data-x')), y: Number(await handle.getAttribute('data-y')) }
  await dragWithoutHover(page, from, { x: from.x, y: from.y - 0.5 * scale })
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).toBeGreaterThan(spotBefore.y + 0.4)
  expect((await positionOf(page, 'Fresnel spot 1')).y).toBeLessThan(spotBefore.y + 0.6)
  expect((await positionOf(page, 'Fresnel spot 1')).x).toBe(spotBefore.x)
  expect((await targetOf(page, spotId))!.y).toBe(1.6)

  // ---- A white bounce board on the actor's shadow side: with bounce light on, the shadow side gets brighter ----
  await tapEmptyScene(page)
  await activate(page, radio(page, 'View', '3D'))
  await settled(page)
  const darkSide = await luminanceAtWorld(page, SHADOW_SIDE)
  noteMissingFloatTargets(darkSide === null)
  await activate(page, radio(page, 'View', 'Plan'))
  await holdAndAdd(page, BOARD, 'Bounce board')
  const boardId = await nodeIdNamed(page, 'Bounce board 1')
  await expect(page.getByRole('complementary', { name: 'Settings', exact: true }).getByRole('button', { name: 'White poly', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect((await targetOf(page, boardId))!.x).toBeCloseTo(actor.x, 6)
  await tapEmptyScene(page)
  await activate(page, radio(page, 'View', '3D'))
  await settled(page)
  if (darkSide !== null) {
    const filled = (await luminanceAtWorld(page, SHADOW_SIDE))!
    test.info().annotations.push({ type: 'bounce fill', description: `shadow side ${darkSide.toPrecision(4)} -> ${filled.toPrecision(4)} nits with the board (${(Math.log2(filled / darkSide)).toFixed(2)} stops)` })
    expect(filled).toBeGreaterThan(darkSide * 1.1)
  }

  // ---- Camera: added by the chair, aimed at the actor by its target dot in the plan, focused on it ----
  await activate(page, radio(page, 'View', 'Plan'))
  await inStage(page, 'camera')
  // The Camera stage opens with the camera view large and the editor inset: the plan alone (the ring's Editor view) to work in.
  await pickOnAddRing(page, 'Editor view')
  await expect.poll(async () => (await editorState(page)).viewLayout).toBe('editor')
  await settled(page)
  await holdAndAdd(page, CAMERA, 'Camera')
  const cameraId = await nodeIdNamed(page, 'Camera 1')
  const chair = await positionOf(page, 'Chair')
  expect((await targetOf(page, cameraId))!.x).toBeCloseTo(chair.x, 6) // the nearest object to where it was held
  // A new camera keeps clear of the objects near where it is added: dragged into its place, it stays aimed at its target.
  await dragInPlan(page, 'Camera 1', CAMERA)
  expect((await targetOf(page, cameraId))!.x).toBeCloseTo(chair.x, 6)
  await settled(page)
  const dot = page.getByRole('button', { name: 'Target of Camera 1', exact: true })
  await expect(dot).toBeVisible()
  const dotAt = { x: Number(await dot.getAttribute('data-x')), y: Number(await dot.getAttribute('data-y')) }
  await dragWithoutHover(page, dotAt, await planPoint(page, actor))
  await expect.poll(async () => Math.hypot((await targetOf(page, cameraId))!.x - actor.x, (await targetOf(page, cameraId))!.z - actor.z)).toBeLessThan(0.05)
  await activate(page, page.getByRole('button', { name: 'Focus on target', exact: true }))
  await savedToStorage(page)
  type StoredCamera = { transform: { position: World }; focusDistance: number; focalLength: number; fNumber: number; sensorWidth: number; sensorHeight: number }
  const cam = (JSON.parse(await readStoredScene(page)) as { nodes: Record<string, StoredCamera> }).nodes[cameraId]!
  const target = (await targetOf(page, cameraId))!
  const p = cam.transform.position
  expect(cam.focusDistance).toBeCloseTo(Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z), 2)

  // ---- The Camera stage's own layout: the actor in frame and in focus, the table where the plan put it ----
  await pickOnAddRing(page, 'Inset view')
  await expect.poll(async () => (await editorState(page)).viewLayout).toBe('inset')
  // A tap on empty floor in the editor inset (bottom left) deselects: the camera view shows the first camera added.
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await settled(page)
  const views = await viewRects(page)
  expect(views.arrangement).toBe('inset')
  const gate = views.gate!
  const inGate = (q: Point) => q.x >= gate.x && q.x <= gate.x + gate.width && q.y >= gate.y && q.y <= gate.y + gate.height
  // The actor's front, facing the camera, at the target's height: a camera from the ring aims at its nearest object's middle (the chair's,
  // 0.5 m up), and dragging the target dot in the plan moves it across the floor, keeping that height. Focus on target focused there.
  const toCamera = { x: p.x - actor.x, z: p.z - actor.z }
  const along = Math.hypot(toCamera.x, toCamera.z)
  const front = { x: actor.x + (toCamera.x / along) * ACTOR_RADIUS, y: target.y, z: actor.z + (toCamera.z / along) * ACTOR_RADIUS }
  const frontOnScreen = (await cameraScreenPointAtWorld(page, front))!
  expect(inGate(frontOnScreen), `the actor at ${JSON.stringify(frontOnScreen)} in the gate ${JSON.stringify(gate)}`).toBe(true)
  // In focus: its blur circle is under the circle of confusion of the camera's sensor, in the camera image's pixels.
  const blur = await call<number | null>(page, 'blurCircleAt', frontOnScreen)
  const image = await call<{ cameraImageWidth: number }>(page, 'viewStats')
  const cocPx = (circleOfConfusion(cam.sensorWidth, cam.sensorHeight) / cam.sensorWidth) * image.cameraImageWidth
  test.info().annotations.push({ type: 'focus', description: `blur circle ${blur?.toFixed(3)} px on the actor; circle of confusion ${cocPx.toFixed(3)} px` })
  expect(blur).not.toBeNull()
  expect(Math.abs(blur!)).toBeLessThan(cocPx)
  // The table, red, in the camera view where its 3D object (placed by the plan) projects (to the right of the actor, clear of the inset).
  const tableId = await nodeIdNamed(page, 'Table')
  const table = (await worldBox(page, tableId))!
  const corners3d = [table.min.x, table.max.x].flatMap((x) => [table.min.y, table.max.y].flatMap((y) => [table.min.z, table.max.z].map((z) => ({ x, y, z }))))
  const projected = await Promise.all(corners3d.map(async (c) => (await cameraScreenPointAtWorld(page, c))!))
  // Its top is in the picture (the frame cuts it below, as a 1.6 m high camera at 4.8 m does).
  for (const [i, q] of projected.entries()) if (corners3d[i]!.y === table.max.y) expect(inGate(q), 'the table top in the gate').toBe(true)
  const xs = projected.map((q) => q.x)
  const ys = projected.map((q) => q.y)
  const top = Math.max(Math.min(...ys), gate.y)
  const box = { x: Math.min(...xs), y: top, width: Math.max(...xs) - Math.min(...xs), height: Math.min(Math.max(...ys), gate.y + gate.height) - top }
  const inset = views.editor!
  expect(box.x > inset.x + inset.width || box.y + box.height < inset.y, 'the table clear of the editor inset').toBe(true)
  // Within the table's outline on screen, most of the picture is its red (a spot's pool on its face is brighter, not another colour).
  const px = await pagePixels(page, box)
  let red = 0
  for (let i = 0; i < px.data.length; i += 4) if (px.data[i]! > 1.6 * px.data[i + 1]! && px.data[i]! > 1.6 * px.data[i + 2]! && px.data[i]! > 40) red++
  test.info().annotations.push({ type: 'table', description: `${((100 * red) / (px.data.length / 4)).toFixed(0)}% red in its outline ${JSON.stringify(box)}` })
  expect(red / (px.data.length / 4), 'the table shows red in the camera view where it stands').toBeGreaterThan(0.3)
  // The far (east) wall is behind them, in frame (1 m up: the camera looks down toward the chair-height target).
  const east = (await worldBox(page, wallIds[2]!))!
  expect(inGate((await cameraScreenPointAtWorld(page, { x: (east.min.x + east.max.x) / 2, y: 1, z: 0 }))!)).toBe(true)

  // ---- A reload brings everything back ----
  await savedToStorage(page)
  const before = await sceneNodes(page)
  const targets = Object.fromEntries(await Promise.all(before.map(async (n) => [n.id, await targetOf(page, n.id)] as const)))
  await page.reload()
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await settled(page)
  expect(await sceneNodes(page)).toEqual(before)
  for (const n of before) expect(await targetOf(page, n.id), n.name).toEqual(targets[n.id])
  const reopened = JSON.parse(await readStoredScene(page)) as { bounds: unknown; bounce: boolean; nodes: Record<string, StoredCamera> }
  expect(reopened.bounds).toEqual({ width: 20, depth: 20, height: 8 })
  expect(reopened.bounce).toBe(true)
  expect(reopened.nodes[cameraId]!.focusDistance).toBe(cam.focusDistance)
  expect((await sceneNodes(page)).map((n) => n.name).sort()).toEqual(['Actor', 'Bounce board 1', 'Camera 1', 'Chair', 'Fresnel spot 1', 'Large soft box 1', 'Small LED panel 1', 'Table', 'Wall 1', 'Wall 2', 'Wall 3'])

  expect(errors).toEqual([])
})
