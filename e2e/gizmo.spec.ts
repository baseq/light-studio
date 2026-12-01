import { type Page } from '@playwright/test'
import {
  test,
  expect,
  activate,
  addFromAddButton,
  deselect,
  dragGizmoHandle,
  dragWithoutHover,
  fill,
  freshNewLayout,
  gizmoHandleAlong,
  gizmoHandleAt,
  holdDrag,
  nodeIdNamed,
  nodeIdOf,
  nodeNames,
  nodeTarget,
  openDrawer,
  press,
  screenAxisOf,
  screenPointAtWorld,
  screenPointOf,
  selectNode,
  setFine,
  setSnap,
  settled,
  tuckDrawer,
  underDrawer,
} from './helpers.js'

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
  await expect.poll(() => nodeNames(page)).not.toContain('Box 1')
}

test('a rotate gizmo drag snaps to 15 degree steps and is one undo step', async ({ page }) => {
  const id = await addBox(page)
  await press(page, 'Rotate')
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  // The Y ring turns the box about the vertical axis; a sideways drag turns it.
  await dragGizmoHandle(page, id, 'Y', { dx: 140, dy: 0 })
  await expect.poll(async () => Math.abs(await num(page, 'Rotation Y'))).toBeGreaterThan(0)
  for (const axis of ['X', 'Y', 'Z']) expect(isMultiple(await num(page, `Rotation ${axis}`), 15)).toBe(true)
  await expectOneUndoStep(page, 'Rotation Y', '0')
})

test('a scale gizmo drag snaps to 0.1 steps and is one undo step', async ({ page }) => {
  const id = await addBox(page)
  await press(page, 'Scale')
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  const dir = await screenAxisOf(page, id, 'x')
  await dragGizmoHandle(page, id, 'X', { dx: dir.x * 120, dy: dir.y * 120 })
  // A 1 m box: its Width is its X scale in metres.
  await expect.poll(() => num(page, 'Width')).not.toBe(1)
  expect(isMultiple(await num(page, 'Width'), 0.1)).toBe(true)
  await expect(field(page, 'Height')).toHaveValue('1')
  await expect(field(page, 'Depth')).toHaveValue('1')
  await expectOneUndoStep(page, 'Width', '1')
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
const unit = (a: Vec): Vec => plus(v(0, 0, 0), a, 1 / Math.hypot(a.x, a.y, a.z))
const position = async (page: Page): Promise<Vec> => v(await num(page, 'Position X'), await num(page, 'Position Y'), await num(page, 'Position Z'))

/** Deselects, then selects Box 1 from the object list: a gizmo that has not been dragged yet. */
async function reselect(page: Page) {
  await deselect(page)
  await expect(field(page, 'Name')).toHaveCount(0)
  await selectNode(page, 'Box 1')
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

type Point = { x: number; y: number }
/** `p` turned counter-clockwise on the page (page y runs down) by `radians` around `c`. */
const turnedAround = (c: Point, p: Point, radians: number): Point => {
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * cos + dy * sin, y: c.y - dx * sin + dy * cos }
}

test('the first rotate-ring drag after selecting turns the object by the angle the pointer sweeps around its centre, as later drags do', async ({ page }) => {
  const id = await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await setSnap(page, false)
  await press(page, 'Rotate')
  await reselect(page)
  // A ring turns by the angle the pointer sweeps around the gizmo's centre on the page (fine transform: as Blender does), counter-clockwise
  // on the page being counter-clockwise seen from the editor camera, which looks down: about +Y. Start on the Y ring; a straight drag to the
  // point half a radian further round sweeps half a radian.
  const angle = 0.5
  const drag = async (): Promise<{ degrees: number; degreesPerPixel: number }> => {
    await settled(page)
    const centre = await screenPointOf(page, id)
    const from = await gizmoHandleAt(page, id, 'Y')
    const to = turnedAround(centre, from, angle)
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

// ---- Fine, Snap from the start, the swept-angle turn and the readout (fine transform, Task 2) ----

const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
/** The object's world position as the scene has it now: mid-drag, before anything is committed. */
const livePosition = (page: Page, id: string) => call<Vec>(page, 'worldPositionOf', id)
/** The turn about +Y (degrees) of a node's stored rotation, which turns about Y alone. */
const yawOf = async (page: Page, id: string) => {
  const q = (await call<{ x: number; y: number; z: number; w: number }>(page, 'nodeRotation', id))!
  return (2 * Math.atan2(q.y, q.w) * 180) / Math.PI
}

/**
 * Presses at `points[0]`, moves through the rest (looking at the page after each move with `each`), and lets go. When any point lies under
 * the open drawer, it is tucked away first and opened again after (as `clearOfDrawer` does).
 */
async function heldDrag(page: Page, points: Point[], each: (i: number) => Promise<void> = async () => {}) {
  const tucked = await underDrawer(page, points)
  if (tucked) await tuckDrawer(page)
  const held = await holdDrag(page, points[0]!)
  for (let i = 1; i < points.length; i++) {
    await held.moveTo(points[i]!)
    await each(i)
  }
  await held.release()
  if (tucked) await openDrawer(page)
}

test('a Fine drag moves a tenth', async ({ page }) => {
  await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await reselect(page)
  const plain = await dragMoveHandle(page, 'X', v(1, 0, 0), v(0.5, 0, 0))
  expect(Math.abs(plain.moved.x - 0.5), `without Fine: moved ${plain.moved.x} m`).toBeLessThanOrEqual(Math.max(0.01, plain.metresPerPixel))
  await setFine(page, true)
  const fine = await dragMoveHandle(page, 'X', v(1, 0, 0), v(0.5, 0, 0))
  expect(Math.abs(fine.moved.x - 0.05), `with Fine: moved ${fine.moved.x} m`).toBeLessThanOrEqual(0.01)
  expect(Math.abs(fine.moved.x - plain.moved.x / 10)).toBeLessThanOrEqual(0.01)
  expect(fine.moved.y).toBe(0)
  expect(fine.moved.z).toBe(0)
})

test('Snap counts from 1.23 m', async ({ page }) => {
  const id = await addBox(page)
  await fill(page, 'Position X', '1.23')
  await fill(page, 'Position Z', '0')
  await setSnap(page, true)
  await reselect(page)
  const start = await position(page)
  expect(start.x).toBe(1.23)
  const on = await gizmoHandleAlong(page, start, v(1, 0, 0), 'X')
  const points: Point[] = []
  for (let i = 0; i <= 12; i++) points.push(await screenPointAtWorld(page, plus(on, v(0.63, 0, 0), i / 12)))
  const seen: number[] = []
  await heldDrag(page, points, async () => {
    seen.push((await livePosition(page, id)).x)
  })
  // Every position during the drag is the start plus whole 0.1 m steps, never a world grid's (1.2, 1.3).
  for (const x of seen) expect(isMultiple(x - 1.23, 0.1), `x ${x} during the drag`).toBe(true)
  expect(Math.max(...seen)).toBeGreaterThan(1.5)
  await expect.poll(() => num(page, 'Position X')).not.toBe(1.23)
  expect(isMultiple((await num(page, 'Position X')) - 1.23, 0.1)).toBe(true)
})

test('a turn follows the finger', async ({ page }) => {
  const id = await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await press(page, 'Rotate')
  await reselect(page)
  /** Sweeps the pointer 90° counter-clockwise on the page around the gizmo's centre, from a point on the Y ring; returns the turn (degrees) and undoes it. */
  const sweep = async (): Promise<number> => {
    await settled(page)
    const centre = await screenPointOf(page, id)
    const from = await gizmoHandleAt(page, id, 'Y')
    const points = Array.from({ length: 13 }, (_, i) => turnedAround(centre, from, ((Math.PI / 2) * i) / 12))
    await heldDrag(page, points)
    await expect.poll(() => num(page, 'Rotation Y')).not.toBe(0)
    const degrees = await yawOf(page, id)
    await press(page, 'Undo')
    await expect(field(page, 'Rotation Y')).toHaveValue('0')
    return degrees
  }
  // Counter-clockwise on the page, seen from the editor camera above: +Y.
  const plain = await sweep()
  expect(Math.abs(plain - 90), `turned ${plain} degrees`).toBeLessThanOrEqual(10)
  await setFine(page, true)
  const fine = await sweep()
  expect(Math.abs(fine - 9), `with Fine: turned ${fine} degrees`).toBeLessThanOrEqual(2)
})

test('the readout shows during the drag and goes after', async ({ page }) => {
  await addBox(page)
  await reselect(page)
  const start = await position(page)
  const on = await gizmoHandleAlong(page, start, v(1, 0, 0), 'X')
  const points: Point[] = []
  for (let i = 0; i <= 6; i++) points.push(await screenPointAtWorld(page, plus(on, v(0.4, 0, 0), i / 6)))
  let shown = ''
  await heldDrag(page, points, async (i) => {
    if (i !== points.length - 1) return
    const readout = page.getByRole('status').filter({ hasText: 'along X' })
    await expect(readout).toBeVisible()
    shown = await readout.innerText()
  })
  expect(shown).toMatch(/^\+\d+ cm along X$/)
  await expect(page.getByTestId('drag-readout')).toHaveCount(0)
  await expect.poll(async () => (await position(page)).x).not.toBe(start.x)
})

test('an aimed camera moved with Fine still faces its target', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Camera', exact: true }))
  await addFromAddButton(page, 'Camera')
  const id = await nodeIdNamed(page, 'Camera 1')
  const target = (await nodeTarget(page, id))!
  expect(target).toBeTruthy()
  await setFine(page, true)
  await settled(page)
  const start = await livePosition(page, id)
  const on = await gizmoHandleAlong(page, start, v(1, 0, 0), 'X')
  const points: Point[] = []
  for (let i = 0; i <= 8; i++) points.push(await screenPointAtWorld(page, plus(on, v(1, 0, 0), i / 8)))
  /** The angle (degrees) between the camera's view (its world -Z) and the direction from where it is now to its target. */
  const offAim = async () => {
    const p = await livePosition(page, id)
    const f = await call<Vec>(page, 'worldForward', id)
    const to = unit(plus(target, p, -1))
    return (Math.acos(Math.min(1, dot(unit(f), to))) * 180) / Math.PI
  }
  let moved = 0
  await heldDrag(page, points, async () => {
    moved = Math.max(moved, Math.abs((await livePosition(page, id)).x - start.x))
    // Mid-drag, after Fine has placed it: still facing the target.
    expect(await offAim()).toBeLessThan(0.01)
  })
  // Fine: a tenth of the 1 m the pointer went.
  expect(moved).toBeGreaterThan(0.05)
  expect(moved).toBeLessThan(0.2)
  await expect.poll(async () => Math.abs((await livePosition(page, id)).x - start.x)).toBeGreaterThan(0.05)
  await settled(page)
  expect(await offAim()).toBeLessThan(0.01)
})

test('one undo step per Fine drag', async ({ page }) => {
  const id = await addBox(page)
  const before = await field(page, 'Position X').inputValue()
  await setFine(page, true)
  const dir = await screenAxisOf(page, id, 'x')
  await dragGizmoHandle(page, id, 'X', { dx: dir.x * 160, dy: dir.y * 160 })
  await expect(field(page, 'Position X')).not.toHaveValue(before)
  await expectOneUndoStep(page, 'Position X', before)
})

// ---- Fix round 1: the readout at the bounds, Fine toggled mid-drag, and a turn past 180° (Review Focus 1 and 2) ----

/** The readout's number, signed (U+2212 is its minus), from text such as "−50 cm along Y" or "+270.0°". */
const readoutNumber = (text: string) => Number(text.replace('−', '-').match(/^[+-][\d.]+/)![0])

test('the readout shows the move the bounds allow, not the one the pointer asked for', async ({ page }) => {
  await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await reselect(page)
  const start = await position(page)
  expect(start.y).toBe(0.5)
  // Down the Y arrow by 1.2 m: the floor holds the box's origin at 0, half a metre down.
  const on = await gizmoHandleAlong(page, start, v(0, 1, 0), 'Y')
  const points: Point[] = []
  for (let i = 0; i <= 12; i++) points.push(await screenPointAtWorld(page, plus(on, v(0, -1.2, 0), i / 12)))
  let shown = ''
  await heldDrag(page, points, async (i) => {
    if (i !== points.length - 1) return
    const readout = page.getByTestId('drag-readout')
    await expect(readout).toBeVisible()
    shown = await readout.innerText()
  })
  await expect.poll(() => num(page, 'Position Y')).toBe(0)
  expect(shown).toBe('−50 cm along Y')
})

test('Fine toggled mid-drag does not jump', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'Shift is a keyboard modifier: on touch, the Fine toggle mid-drag is covered by the unit tests')
  const id = await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await reselect(page)
  const start = await position(page)
  const on = await gizmoHandleAlong(page, start, v(1, 0, 0), 'X')
  // 24 moves of 0.025 m each along the X arrow; Shift held for moves 9 to 16.
  const n = 24
  const step = 0.6 / n
  const points: Point[] = []
  for (let i = 0; i <= n; i++) points.push(await screenPointAtWorld(page, plus(on, v(0.6, 0, 0), i / n)))
  if (await underDrawer(page, points)) await tuckDrawer(page)
  const xs: number[] = [(await livePosition(page, id)).x]
  await page.mouse.move(points[0]!.x, points[0]!.y)
  await page.mouse.down()
  for (let i = 1; i <= n; i++) {
    if (i === 9) await page.keyboard.down('Shift')
    if (i === 17) await page.keyboard.up('Shift')
    await page.mouse.move(points[i]!.x, points[i]!.y)
    xs.push((await livePosition(page, id)).x)
  }
  await page.mouse.up()
  const steps = xs.slice(1).map((x, i) => x - xs[i]!)
  // Never a step larger than one move's normal change (a pixel's rounding allowed): no jump as Shift goes down or up.
  for (const [i, d] of steps.entries()) expect(Math.abs(d), `move ${i + 1}: ${d} m`).toBeLessThanOrEqual(step * 1.5)
  // While Shift was held, a tenth: the 8 moves went 0.02 m in all, and each about a tenth of a step.
  const fine = steps.slice(8, 16)
  for (const [i, d] of fine.entries()) expect(Math.abs(d), `Fine move ${i + 9}: ${d} m`).toBeLessThanOrEqual(step * 0.2)
  expect(Math.abs(fine.reduce((a, b) => a + b, 0) - 0.02)).toBeLessThanOrEqual(0.005)
  // Before and after, full speed.
  expect(Math.abs(steps.slice(0, 8).reduce((a, b) => a + b, 0) - 0.2)).toBeLessThanOrEqual(0.02)
  expect(Math.abs(steps.slice(16).reduce((a, b) => a + b, 0) - 0.2)).toBeLessThanOrEqual(0.02)
})

test('a turn whose finger crosses behind the centre does not flip', async ({ page }) => {
  const id = await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await press(page, 'Rotate')
  await reselect(page)
  await settled(page)
  const centre = await screenPointOf(page, id)
  const from = await gizmoHandleAt(page, id, 'Y')
  // 270° counter-clockwise around the centre, in 36 moves of 7.5°: past the far side (180°) and on.
  const n = 36
  const sweep = (3 * Math.PI) / 2
  const points = Array.from({ length: n + 1 }, (_, i) => turnedAround(centre, from, (sweep * i) / n))
  const seen: number[] = []
  await heldDrag(page, points, async () => {
    const readout = page.getByTestId('drag-readout')
    await expect(readout).toBeVisible()
    seen.push(readoutNumber(await readout.innerText()))
  })
  // Each move adds about 7.5°: never a 360° jump as the finger passes the far side.
  for (let i = 1; i < seen.length; i++) expect(Math.abs(seen[i]! - seen[i - 1]!), `from ${seen[i - 1]}° to ${seen[i]}°`).toBeLessThanOrEqual(15)
  expect(Math.abs(seen.at(-1)! - 270), `the readout ends at ${seen.at(-1)}°`).toBeLessThanOrEqual(10)
  // The box turned that far: +270° about Y is −90° as a stored rotation.
  await expect.poll(() => num(page, 'Rotation Y')).not.toBe(0)
  const yaw = (((await yawOf(page, id)) + 540) % 360) - 180
  expect(Math.abs(yaw - -90), `turned ${yaw} degrees`).toBeLessThanOrEqual(10)
})

// ---- Wider grab areas and the near-miss press (fine transform, Task 3) ----

const touchProject = () => test.info().project.name !== 'desktop'
/** Whether a drag's press is a finger: not on the WebKit project, where Playwright drags with the mouse (`onePointer`). */
const fingerPresses = () => touchProject() && test.info().project.use.browserName !== 'webkit'
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const along = (a: Point, d: Point, k: number): Point => ({ x: a.x + d.x * k, y: a.y + d.y * k })
const handleAt = (page: Page, p: Point) => call<string | null>(page, 'gizmoHandleAtPoint', p)

/**
 * Box 1 at the origin, selected, and Box 2 added. Returns the X arrow's middle (world, and on the page) and the arrow's on-page direction.
 */
async function twoBoxes(page: Page): Promise<{ on: Vec; middle: Point; dir: Point }> {
  await addBox(page)
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(field(page, 'Name')).toHaveValue('Box 2')
  await reselect(page)
  return arrowX(page)
}

async function arrowX(page: Page): Promise<{ on: Vec; middle: Point; dir: Point }> {
  await settled(page)
  const on = await gizmoHandleAlong(page, await position(page), v(1, 0, 0), 'X')
  const middle = await screenPointAtWorld(page, on)
  const ahead = sub(await screenPointAtWorld(page, plus(on, v(0.1, 0, 0))), middle)
  const len = Math.hypot(ahead.x, ahead.y)
  return { on, middle, dir: { x: ahead.x / len, y: ahead.y / len } }
}

/** The page point `px` pixels beyond the end of the X arrow's grab area, out along the arrow from its middle. */
async function pastXGrabArea(page: Page, a: { middle: Point; dir: Point }, px: number): Promise<Point> {
  let s = 0
  while ((await handleAt(page, along(a.middle, a.dir, s))) === 'X') s += 1
  expect(await handleAt(page, along(a.middle, a.dir, s)), 'nothing else just past the X arrow').toBeNull()
  return along(a.middle, a.dir, s + px)
}

/**
 * Moves Box 2 between the editor camera and page point `p`, a third of the way from the scene near `near` (world): a press at `p` that
 * nothing else takes selects it. Then selects Box 1 again.
 */
async function box2Under(page: Page, p: Point, near: Vec): Promise<void> {
  // The world point near `near`, in the plane of Y and Z through it, that lands on `p` (two Newton steps on the page projection).
  let w = near
  for (let i = 0; i < 2; i++) {
    const at = await screenPointAtWorld(page, w)
    const jy = sub(await screenPointAtWorld(page, plus(w, v(0, 0.01, 0))), at)
    const jz = sub(await screenPointAtWorld(page, plus(w, v(0, 0, 0.01))), at)
    const e = sub(p, at)
    const det = jy.x * jz.y - jy.y * jz.x
    w = plus(w, v(0, ((e.x * jz.y - e.y * jz.x) / det) * 0.01, ((jy.x * e.y - jy.y * e.x) / det) * 0.01))
  }
  const eye = (await call<{ position: Vec }>(page, 'editorCamera')).position
  const box = plus(w, plus(eye, w, -1), 1 / 3)
  await selectNode(page, 'Box 2')
  for (const axis of ['X', 'Y', 'Z'] as const) await fill(page, `Position ${axis}`, box[axis.toLowerCase() as 'x' | 'y' | 'z'].toFixed(3))
  await reselect(page)
}

/** Taps (or clicks) at `p`, tucking the drawer away first when it covers `p`. */
async function tapClear(page: Page, p: Point): Promise<void> {
  if (await underDrawer(page, [p])) await tuckDrawer(page)
  if (touchProject()) await page.touchscreen.tap(p.x, p.y)
  else await page.mouse.click(p.x, p.y)
}

/** The point of the X axis through `origin` (world) that lands nearest page point `p`, to a centimetre. */
async function xAxisPointNear(page: Page, origin: Vec, p: Point): Promise<Vec> {
  const t = await page.evaluate(
    ([o, q]) => {
      const hook = (window as unknown as { __lightStudioE2E: { screenPointAt(w: Vec): Point } }).__lightStudioE2E
      let best = { t: 0, d: Infinity }
      for (let i = -500; i <= 500; i++) {
        const s = hook.screenPointAt({ x: o.x + i / 100, y: o.y, z: o.z })
        const d = Math.hypot(s.x - q.x, s.y - q.y)
        if (d < best.d) best = { t: i / 100, d }
      }
      return best.t
    },
    [origin, p] as const,
  )
  return plus(origin, v(t, 0, 0))
}

/**
 * Drags from `from` along the X axis's page direction by the length of `metres` of X there (at the axis point nearest `from`), and checks
 * Box 1 moved along X only, about that far.
 */
async function dragsBox1AlongX(page: Page, from: Point, metres: number): Promise<void> {
  const before = await position(page)
  const at = await xAxisPointNear(page, before, from)
  const delta = sub(await screenPointAtWorld(page, plus(at, v(metres, 0, 0))), await screenPointAtWorld(page, at))
  await dragWithoutHover(page, from, { x: from.x + delta.x, y: from.y + delta.y })
  await expect.poll(() => num(page, 'Position X')).not.toBe(before.x)
  // The press was taken by the gizmo: Box 1 is still the one selected, and it moved along X alone, about as far as the pointer went.
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  const after = await position(page)
  expect(Math.abs(after.x - before.x - metres), `moved ${after.x - before.x} m along X, expected ${metres}`).toBeLessThanOrEqual(0.05 * metres)
  expect(after.y).toBe(before.y)
  expect(after.z).toBe(before.z)
  await press(page, 'Undo')
  await expect.poll(async () => JSON.stringify(await position(page))).toBe(JSON.stringify(before))
}

test('a press just off the X arrow grabs it and keeps the selection', async ({ page }) => {
  const a = await twoBoxes(page)
  // Beside the arrow's middle, square to it, on the side up the page.
  const normal = { x: -a.dir.y, y: a.dir.x }
  const up = normal.y <= 0 ? normal : { x: -normal.x, y: -normal.y }
  const p = along(a.middle, up, touchProject() ? 16 : 8)
  await box2Under(page, p, a.on)
  const again = await arrowX(page)
  expect(Math.hypot(again.middle.x - a.middle.x, again.middle.y - a.middle.y)).toBeLessThan(1)
  await dragsBox1AlongX(page, p, 0.4)
  // Without the gizmo, the same press selects Box 2: it is what lies under that point.
  await deselect(page)
  await expect(field(page, 'Name')).toHaveCount(0)
  await tapClear(page, p)
  await expect(field(page, 'Name')).toHaveValue('Box 2')
})

test('a press beyond the grab area but within the near-miss radius grabs the nearest handle', async ({ page }) => {
  const a = await twoBoxes(page)
  // Past the end of the X arrow's (widened) grab area, where three-stdlib alone picks nothing: 12 px for a finger (24 px radius), 5 px for
  // a mouse (10 px).
  const p = await pastXGrabArea(page, a, fingerPresses() ? 12 : 5)
  expect(await handleAt(page, p)).toBeNull()
  await box2Under(page, p, plus(a.on, v(0.5, 0, 0)))
  await dragsBox1AlongX(page, p, 0.4)
})

test('a tap beyond the radius selects what is under it', async ({ page }) => {
  const a = await twoBoxes(page)
  const p = await pastXGrabArea(page, a, 40)
  expect(await handleAt(page, p)).toBeNull()
  await box2Under(page, p, plus(a.on, v(0.8, 0, 0)))
  await tapClear(page, p)
  await expect(field(page, 'Name')).toHaveValue('Box 2')
})
