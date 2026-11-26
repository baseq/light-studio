import { type Page } from '@playwright/test'
import { test, expect, activate, deselect, dragGizmoHandle, dragWithoutHover, fill, gizmoHandleAlong, nodeIdOf, press, screenAxisOf, screenPointAtWorld, settled } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const num = async (page: Page, label: string) => Number(await field(page, label).inputValue())
const isMultiple = (v: number, step: number) => Math.abs(v / step - Math.round(v / step)) < 1e-3

async function addBox(page: Page): Promise<string> {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  return nodeIdOf(page, 'Box 1')
}

/** One Undo restores the pre-drag value; the next undoes the add, so the drag was exactly one history entry. */
async function expectOneUndoStep(page: Page, label: string, before: string) {
  await press(page, 'Undo')
  await expect(field(page, label)).toHaveValue(before)
  await press(page, 'Undo')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveCount(0)
}

test('a rotate gizmo drag snaps to 15 degree steps and is one undo step', async ({ page }) => {
  const id = await addBox(page)
  await press(page, 'Rotate')
  // The Y ring turns the box about the vertical axis; a sideways drag turns it.
  await dragGizmoHandle(page, id, 'Y', { dx: 140, dy: 0 })
  await expect.poll(async () => Math.abs(await num(page, 'Rotation Y'))).toBeGreaterThan(0)
  for (const axis of ['X', 'Y', 'Z']) expect(isMultiple(await num(page, `Rotation ${axis}`), 15)).toBe(true)
  await expectOneUndoStep(page, 'Rotation Y', '0')
})

test('a scale gizmo drag snaps to 0.1 steps and is one undo step', async ({ page }) => {
  const id = await addBox(page)
  await press(page, 'Scale')
  const dir = await screenAxisOf(page, id, 'x')
  await dragGizmoHandle(page, id, 'X', { dx: dir.x * 120, dy: dir.y * 120 })
  await expect.poll(() => num(page, 'Scale X')).not.toBe(1)
  expect(isMultiple(await num(page, 'Scale X'), 0.1)).toBe(true)
  await expect(field(page, 'Scale Y')).toHaveValue('1')
  await expect(field(page, 'Scale Z')).toHaveValue('1')
  await expectOneUndoStep(page, 'Scale X', '1')
})

// ---- The first drag after selecting ----
//
// A touch press (and a mouse press with no hover before it) picks a handle and starts the drag in the same event. three-stdlib then took
// the drag's start point on its drag plane as the last frame left it, oriented for no handle (or for the previous one), and the whole drag
// landed off by a constant: measured 0.21 m on a 0.53 m X drag, 0.9 m on a first Z drag. These drags run along the page projection of a
// line the handle lies on, so where the object must end is known exactly, and they press with no hover first (see `dragWithoutHover`).

type Vec = { x: number; y: number; z: number }
const v = (x: number, y: number, z: number): Vec => ({ x, y, z })
const plus = (a: Vec, b: Vec, k = 1): Vec => v(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k)
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z
const cross = (a: Vec, b: Vec): Vec => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
const unit = (a: Vec): Vec => plus(v(0, 0, 0), a, 1 / Math.hypot(a.x, a.y, a.z))
const position = async (page: Page): Promise<Vec> => v(await num(page, 'Position X'), await num(page, 'Position Y'), await num(page, 'Position Z'))

async function setSnap(page: Page, on: boolean) {
  const button = page.getByRole('button', { name: 'Snap', exact: true })
  if ((await button.getAttribute('aria-pressed')) !== String(on)) await activate(page, button)
  await expect(button).toHaveAttribute('aria-pressed', String(on))
}

/** Deselects, then selects Box 1 from the hierarchy: a gizmo that has not been dragged yet. */
async function reselect(page: Page) {
  await deselect(page)
  await expect(field(page, 'Name')).toHaveCount(0)
  await activate(page, page.getByRole('treeitem', { name: 'Box 1', exact: true }))
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  await settled(page)
}

/**
 * Drags `handle` from a point on it along the page projection of `along` (world, metres), with no hover before the press, and returns how
 * far the object moved and one page pixel's worth of metres there. Then undoes it: one undo step must put the object back.
 */
async function dragMoveHandle(page: Page, handle: string, on: Vec, along: Vec): Promise<{ moved: Vec; metresPerPixel: number }> {
  await settled(page)
  const before = await position(page)
  const start = await gizmoHandleAlong(page, before, on, handle)
  const from = await screenPointAtWorld(page, start)
  const to = await screenPointAtWorld(page, plus(start, along))
  await dragWithoutHover(page, from, to)
  await expect.poll(async () => JSON.stringify(await position(page))).not.toBe(JSON.stringify(before))
  const after = await position(page)
  await press(page, 'Undo')
  await expect.poll(async () => JSON.stringify(await position(page))).toBe(JSON.stringify(before))
  return { moved: plus(after, before, -1), metresPerPixel: Math.hypot(along.x, along.y, along.z) / Math.hypot(to.x - from.x, to.y - from.y) }
}

test('the first move-handle drag after selecting moves the object as far as the pointer went, with snap off and on, as later drags do', async ({ page }) => {
  await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  const D = 0.53
  // Within 2% of the distance, or a page pixel's worth, whichever is larger.
  const near = (got: number, want: number, metresPerPixel: number, what: string) =>
    expect(Math.abs(got - want), `${what}: moved ${got} m, expected ${want} m`).toBeLessThanOrEqual(Math.max(0.02 * Math.abs(want), metresPerPixel) + 1e-9)

  await setSnap(page, false)
  await reselect(page)
  const first = await dragMoveHandle(page, 'X', v(1, 0, 0), v(D, 0, 0))
  near(first.moved.x, D, first.metresPerPixel, 'first X drag')
  const second = await dragMoveHandle(page, 'X', v(1, 0, 0), v(D, 0, 0))
  near(second.moved.x, D, second.metresPerPixel, 'second X drag')
  near(first.moved.x, second.moved.x, first.metresPerPixel, 'first against second')
  // The first drag of another handle, with the drag plane last oriented for X.
  const z = await dragMoveHandle(page, 'Z', v(0, 0, 1), v(0, 0, D))
  near(z.moved.z, D, z.metresPerPixel, 'first Z drag')
  // A plane handle: along X across the XY square, which leaves the height alone.
  const xy = await dragMoveHandle(page, 'XY', v(1, 1, 0), v(D, 0, 0))
  near(xy.moved.x, D, xy.metresPerPixel, 'XY drag along X')
  near(xy.moved.y, 0, xy.metresPerPixel, 'XY drag along X, height')

  // Snapped: the 0.53 m drag from 0 lands on 0.5 exactly, the first time as every time.
  await setSnap(page, true)
  await reselect(page)
  expect((await dragMoveHandle(page, 'X', v(1, 0, 0), v(D, 0, 0))).moved.x).toBe(0.5)
  expect((await dragMoveHandle(page, 'X', v(1, 0, 0), v(D, 0, 0))).moved.x).toBe(0.5)
})

test('the first rotate-ring drag after selecting turns the object by the angle the pointer gives, as later drags do', async ({ page }) => {
  await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await setSnap(page, false)
  await press(page, 'Rotate')
  await reselect(page)
  const o = await position(page)
  const cam = await page.evaluate(() => (window as unknown as { __lightStudioE2E: { editorCamera(): { position: Vec; target: Vec } } }).__lightStudioE2E.editorCamera())
  // three-stdlib turns a ring by the pointer's travel on the camera-facing plane through the object, along (ring axis x eye), times
  // 20 / (distance to the camera) radians per metre. Start on the Y ring where it crosses the page horizontal through the object; move
  // within that plane by enough for half a radian.
  const forward = unit(plus(cam.target, cam.position, -1))
  const eye = unit(plus(cam.position, o, -1))
  const across = unit(cross(v(0, 1, 0), eye))
  const inPlane = unit(plus(across, forward, -dot(across, forward)))
  const radiansPerMetre = (dot(inPlane, across) * 20) / Math.hypot(cam.position.x - o.x, cam.position.y - o.y, cam.position.z - o.z)
  const angle = 0.5
  const along = plus(v(0, 0, 0), inPlane, angle / radiansPerMetre)
  const drag = async (): Promise<{ degrees: number; degreesPerPixel: number }> => {
    await settled(page)
    const start = await gizmoHandleAlong(page, o, unit(cross(forward, v(0, 1, 0))), 'Y')
    const from = await screenPointAtWorld(page, start)
    const to = await screenPointAtWorld(page, plus(start, along))
    await dragWithoutHover(page, from, to)
    await expect.poll(() => num(page, 'Rotation Y')).not.toBe(0)
    const degrees = await num(page, 'Rotation Y')
    await press(page, 'Undo')
    await expect(field(page, 'Rotation Y')).toHaveValue('0')
    return { degrees, degreesPerPixel: ((angle * 180) / Math.PI) / Math.hypot(to.x - from.x, to.y - from.y) }
  }
  const want = (angle * 180) / Math.PI
  const first = await drag()
  expect(Math.abs(first.degrees - want), `first: ${first.degrees} degrees, expected ${want}`).toBeLessThanOrEqual(Math.max(0.02 * want, first.degreesPerPixel))
  const second = await drag()
  expect(Math.abs(second.degrees - want), `second: ${second.degrees} degrees, expected ${want}`).toBeLessThanOrEqual(Math.max(0.02 * want, second.degreesPerPixel))
})
