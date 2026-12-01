import { type Page } from '@playwright/test'
import {
  test,
  expect,
  activate,
  addFromAddButton,
  dragWithoutHover,
  editorState,
  fill,
  freshNewLayout,
  holdDrag,
  nodeIdNamed,
  openSceneDocument,
  press,
  readStoredScene,
  savedToStorage,
  sceneNodes,
  setFine,
  setSnap,
  settled,
  tapAt,
  tapEmptyScene,
} from './helpers.js'

// M3 Task 4: lights and cameras aimed at a target (spec 7.5, 7.6): a ring adds them aimed at the nearest object, the plan's target dot
// turns them, the side view sets heights, and a scene saved before targets (version 4, by M2) opens unchanged (migrations 4 -> 5 -> 6).

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
/** Calls a method of the browser hook (`/?e2e`) with arguments. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>

const planPoint = (page: Page, w: World) => call<Point>(page, 'planPointAtWorld', w)
const targetOf = (page: Page, id: string) => call<World | null>(page, 'nodeTarget', id)
const forwardOf = (page: Page, id: string) => call<World>(page, 'worldForward', id)
const positionOf = async (page: Page, name: string) => (await sceneNodes(page)).find((n) => n.name === name)!.position
const radio = (page: Page, group: 'View' | 'Stage', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })

const unit = (v: World): World => {
  const l = Math.hypot(v.x, v.y, v.z)
  return { x: v.x / l, y: v.y / l, z: v.z / l }
}
/** The angle between two directions, in degrees. */
const angleBetween = (a: World, b: World) => {
  const u = unit(a)
  const v = unit(b)
  return (Math.acos(Math.min(1, u.x * v.x + u.y * v.y + u.z * v.z)) * 180) / Math.PI
}
/** Expects the object to look (its world -Z) at `target` from `from`, to within 0.01 degrees. */
async function expectAimedAt(page: Page, id: string, from: World, target: World) {
  const f = await forwardOf(page, id)
  expect(angleBetween(f, { x: target.x - from.x, y: target.y - from.y, z: target.z - from.z })).toBeLessThan(0.01)
}

/**
 * Box 1 at the origin and Box 2 at x 4 (so the plan's first fit shows both), then the plan in the Light stage, a tap on the floor at
 * (1.2, 1.2) (nearer Box 1) and a Fresnel spot from the Add button there. Returns the light's id.
 */
async function fresnelNearBox(page: Page): Promise<string> {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await addFromAddButton(page, 'Box')
  await fill(page, 'Position X', '4')
  await expect.poll(async () => (await positionOf(page, 'Box 2')).x).toBe(4)
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await activate(page, radio(page, 'View', 'Plan'))
  await activate(page, radio(page, 'Stage', 'Light'))
  await expect(radio(page, 'View', 'Plan')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  const spot = await planPoint(page, { x: 1.2, y: 0, z: 1.2 })
  await tapAt(page, { x: Math.round(spot.x), y: Math.round(spot.y) })
  await expect(page.getByTestId('add-point')).toBeVisible()
  await addFromAddButton(page, 'Fresnel spot')
  const id = await nodeIdNamed(page, 'Fresnel spot 1')
  await settled(page)
  return id
}

test('a Fresnel added from the Light ring near a box is aimed at the box’s top (no higher than 1.6 m), and its -Z points there', async ({ page }) => {
  const id = await fresnelNearBox(page)
  expect(await targetOf(page, id)).toEqual({ x: 0, y: 1, z: 0 })
  const p = await positionOf(page, 'Fresnel spot 1')
  expect(p.y).toBe(2)
  await expectAimedAt(page, id, p, { x: 0, y: 1, z: 0 })
  // The plan draws its target dot with a dashed line to it, where the target is; no direction tick.
  const dot = page.getByTestId(`target-dot-${id}`)
  await expect(dot).toBeAttached()
  await expect(page.getByTestId(`aim-line-${id}`)).toBeAttached()
  await expect(page.getByTestId(`direction-tick-${id}`)).toHaveCount(0)
  const at = await planPoint(page, { x: 0, y: 0, z: 0 })
  const rect = await page.getByTestId('plan-overlay').boundingBox()
  expect(Number(await dot.getAttribute('cx')) + rect!.x).toBeCloseTo(at.x, 3)
  expect(Number(await dot.getAttribute('cy')) + rect!.y).toBeCloseTo(at.y, 3)
  // One undo step takes the light (and its aim) away.
  await press(page, 'Undo')
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === 'Fresnel spot 1')).toBe(false)
})

test('dragging its target dot in the plan turns the light to follow (its beam too), in one undo step', async ({ page }) => {
  const id = await fresnelNearBox(page)
  await setSnap(page, false)
  await settled(page)
  const handle = page.getByRole('button', { name: 'Target of Fresnel spot 1', exact: true })
  await expect(handle).toBeVisible()
  const from = { x: Number(await handle.getAttribute('data-x')), y: Number(await handle.getAttribute('data-y')) }
  const mpp = (await call<{ metresPerPixel: number }>(page, 'planZoom')).metresPerPixel
  // 60 px up the screen: north (-z).
  await dragWithoutHover(page, from, { x: from.x, y: from.y - 60 })
  await expect.poll(async () => (await targetOf(page, id))?.z).toBeLessThan(0)
  const t = (await targetOf(page, id))!
  expect(t.x).toBeCloseTo(0, 9)
  expect(t.y).toBe(1)
  expect(t.z).toBeCloseTo(-60 * mpp, 6)
  const p = await positionOf(page, 'Fresnel spot 1')
  await settled(page)
  await expectAimedAt(page, id, p, t)
  // The beam (drawn from the light's world aim, ruling 7) opens toward the new target on the plan.
  const beam = (await page.getByTestId(`beam-${id}`).getAttribute('d'))!
  const nums = [...beam.matchAll(/-?\d+(\.\d+)?(e-?\d+)?/g)].map((m) => Number(m[0]))
  const apex = { x: nums[0]!, y: nums[1]! }
  const left = { x: nums[2]!, y: nums[3]! }
  const right = { x: nums[nums.length - 2]!, y: nums[nums.length - 1]! }
  const mid = { x: (left.x + right.x) / 2 - apex.x, y: (left.y + right.y) / 2 - apex.y }
  const lightAt = await planPoint(page, p)
  const targetAt = await planPoint(page, t)
  const toTarget = { x: targetAt.x - lightAt.x, y: targetAt.y - lightAt.y }
  expect(angleBetween({ x: mid.x, y: mid.y, z: 0 }, { x: toTarget.x, y: toTarget.y, z: 0 })).toBeLessThan(0.5)
  await press(page, 'Undo')
  await expect.poll(() => targetOf(page, id)).toEqual({ x: 0, y: 1, z: 0 })
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === 'Fresnel spot 1')).toBe(true)
})

test('dragging the light up 0.5 m in the side view sets its height and changes the tilt, in one undo step', async ({ page }) => {
  const id = await fresnelNearBox(page)
  const view = page.getByRole('group', { name: 'Side view', exact: true })
  await expect(view).toBeVisible()
  await expect(view).toContainText('2.00 m')
  await expect(view).toContainText('1.00 m')
  const tilt = page.getByTestId('side-tilt')
  const tiltBefore = await tilt.textContent()
  expect(tiltBefore).toMatch(/^tilt \d+° down$/)
  const handle = page.getByRole('slider', { name: 'Height of Fresnel spot 1', exact: true })
  const scale = Number(await view.getAttribute('data-scale'))
  const from = { x: Number(await handle.getAttribute('data-x')), y: Number(await handle.getAttribute('data-y')) }
  // Snapping is on (0.1 m steps): 0.5 m up lands on 2.5 m exactly.
  await setSnap(page, true)
  await dragWithoutHover(page, from, { x: from.x, y: from.y - 0.5 * scale })
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).toBe(2.5)
  await expect(view).toContainText('2.50 m')
  await expect(tilt).not.toHaveText(tiltBefore!)
  expect(await targetOf(page, id)).toEqual({ x: 0, y: 1, z: 0 })
  await expectAimedAt(page, id, await positionOf(page, 'Fresnel spot 1'), { x: 0, y: 1, z: 0 })
  await press(page, 'Undo')
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).toBe(2)
  await expect(tilt).toHaveText(tiltBefore!)
  // The step before is the add itself.
  expect((await sceneNodes(page)).some((n) => n.name === 'Fresnel spot 1')).toBe(true)
})

// Fine moves and turns (final review I1): the side view's height drag follows the plan's rules.
test('in the side view, Fine raises the light a tenth and Snap counts from 1.23 m, with the readout; one undo step each', async ({ page }) => {
  const id = await fresnelNearBox(page)
  await fill(page, 'Position Y', '1.23')
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).toBe(1.23)
  const view = page.getByRole('group', { name: 'Side view', exact: true })
  const handle = page.getByRole('slider', { name: 'Height of Fresnel spot 1', exact: true })
  await expect(view).toContainText('1.23 m')
  await settled(page)
  const scale = Number(await view.getAttribute('data-scale'))
  const at = async () => ({ x: Number(await handle.getAttribute('data-x')), y: Number(await handle.getAttribute('data-y')) })
  // Fine: 1 m of travel up the screen raises it 0.1 m; the readout shows it while the finger is down.
  await setFine(page, true)
  let from = await at()
  let held = await holdDrag(page, from)
  await held.moveTo({ x: from.x, y: from.y - 1 * scale })
  await expect(page.getByTestId('drag-readout')).toHaveText(/^\+\d+(\.\d)? cm along Y · Fine$/)
  await held.release()
  await expect(page.getByTestId('drag-readout')).toHaveCount(0)
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).not.toBe(1.23)
  expect(Math.abs((await positionOf(page, 'Fresnel spot 1')).y - 1.33)).toBeLessThan(0.002)
  await press(page, 'Undo')
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).toBe(1.23)
  // Snap (Fine off): 0.37 m up in steps, every height on the way 1.23 plus whole 0.1 m steps, never 1.3 or 1.6.
  await setFine(page, false)
  await setSnap(page, true)
  await settled(page)
  from = await at()
  held = await holdDrag(page, from)
  const seen: number[] = []
  for (let i = 1; i <= 8; i++) {
    await held.moveTo({ x: from.x, y: from.y - (0.37 * scale * i) / 8 })
    seen.push((await call<World>(page, 'worldPositionOf', id)).y)
  }
  await expect(page.getByTestId('drag-readout')).toHaveText('+40 cm along Y · Snap')
  await held.release()
  for (const y of seen) expect(Math.abs((y - 1.23) / 0.1 - Math.round((y - 1.23) / 0.1)), `y ${y} during the drag`).toBeLessThan(1e-6)
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).not.toBe(1.23)
  expect((await positionOf(page, 'Fresnel spot 1')).y).toBeCloseTo(1.63, 6)
  await press(page, 'Undo')
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).y).toBe(1.23)
})

test('a camera from the Camera ring arrives aimed; Focus on target sets its focus to the target’s distance', async ({ page }) => {
  await fresnelNearBox(page)
  await activate(page, radio(page, 'Stage', 'Camera'))
  await addFromAddButton(page, 'Camera')
  const id = await nodeIdNamed(page, 'Camera 1')
  const t = (await targetOf(page, id))!
  // At the top of the nearest box (both are 1 m cubes on the floor): a camera aims at its subject's top, no higher than 1.6 m (aim-lock design, rule 6).
  expect(t.y).toBe(1)
  await expect(page.getByTestId(`target-dot-${id}`)).toBeAttached()
  await activate(page, page.getByRole('button', { name: 'Focus on target', exact: true }))
  await savedToStorage(page)
  const stored = JSON.parse(await readStoredScene(page)) as { nodes: Record<string, { transform: { position: World }; focusDistance: number }> }
  const cam = stored.nodes[id]!
  const p = cam.transform.position
  expect(cam.focusDistance).toBeCloseTo(Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z), 6)
})

/** A version 4 scene as M2 saved it: no gels, no targets. A turned spot, a sun, a camera looking at a box, and a shot moving the spot. */
function m2Scene() {
  const tr = (position: World, rotation = { x: 0, y: 0, z: 0, w: 1 }) => ({ position, rotation, scale: { x: 1, y: 1, z: 1 } })
  const s = Math.sin(0.4)
  const c = Math.cos(0.4)
  const light = { visible: true, parentId: null, enabled: true, colorKelvin: 5600, coneDeg: 40, penumbra: 0.2, width: 1, height: 1, shadowMapSize: 1024 }
  const nodes = {
    spot: { ...light, id: 'spot', kind: 'light', name: 'Key', lightType: 'spot', intensity: 1000, castShadow: true, transform: tr({ x: 1, y: 2.5, z: 1 }, { x: -0.2, y: 0.3, z: 0.05, w: Math.sqrt(1 - 0.04 - 0.09 - 0.0025) }) },
    sun: { ...light, id: 'sun', kind: 'light', name: 'Sun', lightType: 'sun', intensity: 100000, castShadow: true, transform: tr({ x: 3, y: 4, z: 2 }) },
    cam: {
      id: 'cam', kind: 'camera', name: 'Camera 1', parentId: null, visible: true, transform: tr({ x: 0, y: 1.6, z: 4 }, { x: 0, y: s, z: 0, w: c }),
      sensorPreset: 'full-frame', sensorWidth: 36, sensorHeight: 24, focalLength: 35, fNumber: 2.8, focusDistance: 3, iso: 800, shutterAngle: 180, frameRate: 24, ndStops: 0, frameGuide: '16:9',
    },
    box: { id: 'box', kind: 'prop', name: 'Box 1', parentId: null, visible: true, transform: tr({ x: 0, y: 0.5, z: 0 }), shape: 'box', color: '#b8b8b8', surface: 'paint', castShadow: true, receiveShadow: true },
  }
  return {
    version: 4,
    metadata: { title: 'Saved by M2', author: '', created: 1, modified: 1 },
    nodes,
    nodeOrder: ['spot', 'sun', 'cam', 'box'],
    shots: { s1: { id: 's1', name: 'Wide', notes: '', cameraId: 'cam', overrides: { spot: { transform: tr({ x: -1, y: 3, z: 0 }) } } } },
    shotOrder: ['s1'],
    assets: {},
    environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 9 },
    activeCameraId: 'cam',
  }
}

test('a version 4 scene saved by M2 opens unchanged: the same transforms, every light and camera free', async ({ page }) => {
  const doc = m2Scene()
  await openSceneDocument(page, doc)
  await settled(page)
  for (const [id, n] of Object.entries(doc.nodes)) {
    expect(await call<World>(page, 'nodeRotation', id), id).toEqual(n.transform.rotation)
    expect((await sceneNodes(page)).find((s) => s.id === id)!.position, id).toEqual(n.transform.position)
    if (n.kind === 'light' || n.kind === 'camera') expect(await targetOf(page, id), id).toBeNull()
  }
  // The objects in the scene face exactly as their stored rotations say (nothing re-aimed them).
  const q = doc.nodes.spot.transform.rotation
  const want = { x: -2 * (q.x * q.z + q.w * q.y), y: -2 * (q.y * q.z - q.w * q.x), z: -(1 - 2 * (q.x * q.x + q.y * q.y)) }
  const f = await forwardOf(page, 'spot')
  expect(angleBetween(f, want)).toBeLessThan(1e-4)
})
