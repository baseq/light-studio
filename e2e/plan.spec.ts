import { type Page } from '@playwright/test'
import {
  test,
  expect,
  activate,
  addFromAddButton,
  dragWithoutHover,
  editorState,
  fill,
  fingers,
  pixelColour,
  framesRenderedDuring,
  freshNewLayout,
  holdAt,
  holdCount,
  holdDrag,
  nodeIdNamed,
  press,
  sceneNodes,
  setFine,
  setSnap,
  settled,
  tapAt,
  tapEmptyScene,
  tuckDrawer,
  underDrawer,
} from './helpers.js'

// M3 Task 3: the overhead Plan view: drawn where the plan maths says, direct drags on the floor, the rotate handle, pan and
// pinch/wheel zoom, holds (review focus 1 in the plan, ruling P4), and no frames while idle.

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
type View = { centre: { x: number; z: number }; metresPerPixel: number }
/** Calls a method of the browser hook (`/?e2e`) with arguments. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>

const planPoint = (page: Page, w: World) => call<Point>(page, 'planPointAtWorld', w)
const planView = (page: Page) => call<View>(page, 'planZoom')
const editorRect = async (page: Page) => (await call<{ editor: { x: number; y: number; width: number; height: number } }>(page, 'viewRects')).editor
const rotationOf = (page: Page, id: string) => call<{ x: number; y: number; z: number; w: number }>(page, 'nodeRotation', id)
const positionOf = async (page: Page, name: string) => (await sceneNodes(page)).find((n) => n.name === name)!.position

/** The floor point under a page point, from the plan's view and the editor rectangle (the inverse of `planPointAtWorld`). */
async function floorAt(page: Page, p: Point): Promise<{ x: number; z: number }> {
  const v = await planView(page)
  const r = await editorRect(page)
  return { x: v.centre.x + (p.x - r.x - r.width / 2) * v.metresPerPixel, z: v.centre.z + (p.y - r.y - r.height / 2) * v.metresPerPixel }
}

const viewRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name, exact: true })

/** A box at (1, y, 2) (y 0 unless asked), then, with nothing selected, the plan (fitted to the scene on entering it). */
async function boxInPlan(page: Page, y = 0): Promise<string> {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await fill(page, 'Position X', '1')
  await fill(page, 'Position Y', String(y))
  await fill(page, 'Position Z', '2')
  await expect.poll(async () => (await positionOf(page, 'Box 1')).z).toBe(2)
  // Nothing selected, so no drawer: the plan's first fit uses the whole width (it fits into what an open drawer leaves).
  await tapEmptyScene(page)
  await expect(page.getByRole('complementary', { name: 'Settings', exact: true })).toHaveCount(0)
  await activate(page, viewRadio(page, 'Plan'))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  return nodeIdNamed(page, 'Box 1')
}

/** The mean position (CSS px) of the clearly darker-than-paper pixels in a page rectangle, from a real screenshot. */
async function darkCentroid(page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<Point & { count: number }> {
  const ratio = await page.evaluate(() => window.devicePixelRatio)
  const base64 = (await page.screenshot({ clip })).toString('base64')
  const c = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = bmp.width
    canvas.height = bmp.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data
    let sx = 0
    let sy = 0
    let n = 0
    for (let y = 0; y < bmp.height; y++)
      for (let x = 0; x < bmp.width; x++) {
        const i = (y * bmp.width + x) * 4
        // The object's fill (196) and outline (38); the paper (~243) and the grid's lines (>= 217 here) are lighter.
        if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) < 205) {
          sx += x + 0.5
          sy += y + 0.5
          n++
        }
      }
    return { x: sx / n, y: sy / n, count: n }
  }, base64)
  return { x: clip.x + c.x / ratio, y: clip.y + c.y / ratio, count: c.count }
}

/** A new layout's bounds (DEFAULT_BOUNDS in src/core/scene/bounds.ts), centred on the origin. */
const DEFAULT_BOUNDS = { width: 20, depth: 20 }

/** The set's boundary on the page: its floor corners. */
async function boundaryOnPage(page: Page) {
  const w = DEFAULT_BOUNDS.width / 2
  const d = DEFAULT_BOUNDS.depth / 2
  const nw = await planPoint(page, { x: -w, y: 0, z: -d })
  const se = await planPoint(page, { x: w, y: 0, z: d })
  return { left: nw.x, top: nw.y, right: se.x, bottom: se.y }
}

/** The boundary framed in the part of the screen below the top bar: all of it in view, centred across, touching the margin on one side. */
async function expectBoundaryFramed(page: Page) {
  const r = await editorRect(page)
  const bar = (await page.getByRole('radiogroup', { name: 'View', exact: true }).boundingBox())!
  const below = bar.y + bar.height
  const b = await boundaryOnPage(page)
  expect(b.left).toBeGreaterThanOrEqual(r.x)
  expect(b.right).toBeLessThanOrEqual(r.x + r.width)
  expect(b.top).toBeGreaterThan(below)
  expect(b.bottom).toBeLessThanOrEqual(r.y + r.height)
  expect((b.left + b.right) / 2).toBeCloseTo(r.x + r.width / 2, 3)
}

test('switching to Plan frames the set’s boundary, not the lone box; the box is drawn where planPointAtWorld says, its pixel centroid within 1 px', async ({ page }) => {
  await boxInPlan(page)
  const v = await planView(page)
  const p = await planPoint(page, { x: 1, y: 0, z: 2 })
  // The whole 20 x 20 m set in view (plan-fit design, rules 1 and 2), not the 1 m box filling the screen.
  await expectBoundaryFramed(page)
  expect(1 / v.metresPerPixel).toBeLessThan(120)
  const half = 0.5 / v.metresPerPixel
  const margin = 3
  const clip = { x: Math.round(p.x - half - margin), y: Math.round(p.y - half - margin), width: Math.round(2 * (half + margin)), height: Math.round(2 * (half + margin)) }
  const c = await darkCentroid(page, clip)
  // Most of the clip is the box (its 1 m square), so the centroid is the box's.
  expect(c.count / ((clip.width * clip.height) * (await page.evaluate(() => window.devicePixelRatio)) ** 2)).toBeGreaterThan(0.7)
  expect(Math.abs(c.x - p.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(c.y - p.y)).toBeLessThanOrEqual(1)
  // And the e2e hook's own projection agrees in the plan.
  const id = await nodeIdNamed(page, 'Box 1')
  const s = await call<Point>(page, 'screenPointOf', id)
  expect(s.x).toBeCloseTo(p.x, 6)
  expect(s.y).toBeCloseTo(p.y, 6)
})

test('after a pinch or a wheel zoom, Fit frames the set’s boundary again, with no undo step (plan-fit design, rule 3)', async ({ page }) => {
  await boxInPlan(page)
  const framed = await planView(page)
  const r = await editorRect(page)
  const at = { x: r.x + r.width * 0.3, y: r.y + r.height * 0.6 }
  if (test.info().project.name === 'desktop') {
    await page.mouse.move(at.x, at.y)
    await page.mouse.wheel(0, -400)
  } else {
    const f = await fingers(page)
    await f.down(1, { x: at.x - 20, y: at.y })
    await f.down(2, { x: at.x + 20, y: at.y })
    for (let i = 1; i <= 8; i++) {
      await f.move(1, { x: at.x - 20 - 12 * i, y: at.y })
      await f.move(2, { x: at.x + 20 + 12 * i, y: at.y })
    }
    await f.up(1)
    await f.up(2)
    await f.done()
  }
  await expect.poll(async () => (await planView(page)).metresPerPixel).toBeLessThan(framed.metresPerPixel)
  const undoable = await page.getByRole('button', { name: 'Undo', exact: true }).isEnabled()
  await activate(page, page.getByRole('button', { name: 'Fit', exact: true }))
  await expect.poll(async () => (await planView(page)).metresPerPixel).toBeCloseTo(framed.metresPerPixel, 9)
  const v = await planView(page)
  expect(v.centre.x).toBeCloseTo(framed.centre.x, 6)
  expect(v.centre.z).toBeCloseTo(framed.centre.z, 6)
  await expectBoundaryFramed(page)
  expect(await page.getByRole('button', { name: 'Undo', exact: true }).isEnabled()).toBe(undoable)
})

test('dragging the box 100 px right moves it by exactly 100 x metresPerPixel (snap off), in 3D too, in one undo step', async ({ page }) => {
  const id = await boxInPlan(page, 0.5)
  await setSnap(page, false)
  await settled(page)
  const v = await planView(page)
  const from = await planPoint(page, { x: 1, y: 0, z: 2 })
  await dragWithoutHover(page, from, { x: from.x + 100, y: from.y })
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).not.toBe(1)
  const p = await positionOf(page, 'Box 1')
  expect(p.x).toBeCloseTo(1 + 100 * v.metresPerPixel, 9)
  expect(p.y).toBe(0.5)
  expect(p.z).toBeCloseTo(2, 9)
  // The view did not pan (the drag started on the box), and the 3D object is where the document says.
  expect(await planView(page)).toEqual(v)
  const w = await call<World>(page, 'worldPositionOf', id)
  expect(w.x).toBeCloseTo(p.x, 9)
  expect(w.z).toBeCloseTo(2, 9)
  // In 3D it is drawn where the moved position projects.
  await activate(page, viewRadio(page, '3D'))
  await expect(viewRadio(page, '3D')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  const at3d = await call<Point>(page, 'screenPointOf', id)
  await press(page, 'Undo')
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).toBe(1)
  await settled(page)
  const back3d = await call<Point>(page, 'screenPointOf', id)
  expect(Math.hypot(at3d.x - back3d.x, at3d.y - back3d.y)).toBeGreaterThan(5)
  // One undo step: the next undo takes back the position edits, not a second part of the drag.
  expect((await positionOf(page, 'Box 1')).z).toBe(2)
})

/**
 * How exactly a turn by the rotate handle is checked. WebKit's driver puts the pointer on whole pixels, and the plan frames the whole set
 * (plan-fit design), so the handle is only some 60 px from the box's centre: the rounding is worth up to about 0.3° there.
 */
const turnDigits = () => (test.info().project.metadata.ipadSafari === true ? 2 : 6)

test('the rotate handle turns the selected box 90° (to face east) in one undo step', async ({ page }) => {
  await boxInPlan(page)
  const centre = await planPoint(page, { x: 1, y: 0, z: 2 })
  await tapAt(page, centre)
  const handle = page.getByRole('slider', { name: 'Turn Box 1', exact: true })
  await expect(handle).toBeVisible()
  await settled(page)
  const hx = Number(await handle.getAttribute('data-x'))
  const hy = Number(await handle.getAttribute('data-y'))
  // North of the box (its local -Z): straight above its centre on the screen.
  expect(hx).toBeCloseTo(centre.x, 3)
  expect(hy).toBeLessThan(centre.y)
  const r = centre.y - hy
  await dragWithoutHover(page, { x: hx, y: hy }, { x: centre.x + r, y: centre.y })
  const id = await nodeIdNamed(page, 'Box 1')
  const digits = turnDigits()
  await expect.poll(async () => (await rotationOf(page, id)).y).toBeCloseTo(-Math.SQRT1_2, digits)
  const q = await rotationOf(page, id)
  expect(q.x).toBeCloseTo(0, 9)
  expect(q.z).toBeCloseTo(0, 9)
  expect(q.w).toBeCloseTo(Math.SQRT1_2, digits)
  await expect(handle).toHaveAttribute('aria-valuenow', '-90')
  await press(page, 'Undo')
  await expect.poll(async () => rotationOf(page, id)).toEqual({ x: 0, y: 0, z: 0, w: 1 })
  // The position edits are the step before.
  expect((await positionOf(page, 'Box 1')).x).toBe(1)
})

// Fine moves and turns (spec 2026-11-29, section 6): the plan follows the same Fine and Snap rules as the gizmo.

/** Selects Box 1 (at (1, 0, 2)) with a tap in the plan, and turns Fine on with the Transform bar (shown while something is selected). */
async function fineOnBox(page: Page, id: string): Promise<void> {
  await tapAt(page, await planPoint(page, { x: 1, y: 0, z: 2 }))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(id)
  await setFine(page, true)
}

/** The page points of a quarter turn clockwise on the screen round `centre`, starting at `from`. */
const quarterTurn = (centre: Point, from: Point): Point[] =>
  Array.from({ length: 10 }, (_, i) => {
    const a = ((Math.PI / 2) * i) / 9
    const dx = from.x - centre.x
    const dy = from.y - centre.y
    return { x: centre.x + dx * Math.cos(a) - dy * Math.sin(a), y: centre.y + dx * Math.sin(a) + dy * Math.cos(a) }
  })

test('a Fine drag in the plan moves a tenth', async ({ page }) => {
  const id = await boxInPlan(page, 0.5)
  await fineOnBox(page, id)
  // Fine stays on with nothing selected (an editor setting); a drag selects without opening the drawer.
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await settled(page)
  const v = await planView(page)
  const from = await planPoint(page, { x: 1, y: 0, z: 2 })
  const held = await holdDrag(page, from)
  await held.moveTo({ x: from.x + 100, y: from.y })
  // The readout shows the change while the finger is down, and goes when it lifts.
  await expect(page.getByTestId('drag-readout')).toHaveText(/^\+\d+(\.\d)? cm along X · Fine$/)
  await held.release()
  await expect(page.getByTestId('drag-readout')).toHaveCount(0)
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).not.toBe(1)
  const p = await positionOf(page, 'Box 1')
  expect(p.x).toBeCloseTo(1 + 10 * v.metresPerPixel, 9)
  expect(p.y).toBe(0.5)
  expect(p.z).toBeCloseTo(2, 9)
})

test('Snap in the plan counts from the start', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await fill(page, 'Position X', '1.23')
  await fill(page, 'Position Z', '0.5')
  await expect.poll(async () => (await positionOf(page, 'Box 1')).z).toBe(0.5)
  await setSnap(page, true)
  await tapEmptyScene(page)
  await expect(page.getByRole('complementary', { name: 'Settings', exact: true })).toHaveCount(0)
  await activate(page, viewRadio(page, 'Plan'))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  const id = await nodeIdNamed(page, 'Box 1')
  const v = await planView(page)
  const from = await planPoint(page, { x: 1.23, y: 0, z: 0.5 })
  // 0.37 m to the right, in steps: every position on the way is 1.23 plus whole 0.1 m steps, never a world grid's 1.3 or 1.6.
  const px = 0.37 / v.metresPerPixel
  const held = await holdDrag(page, from)
  const seen: number[] = []
  for (let i = 1; i <= 8; i++) {
    await held.moveTo({ x: from.x + (px * i) / 8, y: from.y })
    seen.push((await call<World>(page, 'worldPositionOf', id)).x)
  }
  await held.release()
  for (const x of seen) expect(Math.abs((x - 1.23) / 0.1 - Math.round((x - 1.23) / 0.1)), `x ${x} during the drag`).toBeLessThan(1e-6)
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).not.toBe(1.23)
  const p = await positionOf(page, 'Box 1')
  expect(p.x).toBeCloseTo(1.63, 6)
  expect(p.z).toBeCloseTo(0.5, 9)
})

test('the rotate handle with Fine turns a tenth', async ({ page }) => {
  const id = await boxInPlan(page)
  await fineOnBox(page, id)
  const centre = await planPoint(page, { x: 1, y: 0, z: 2 })
  const handle = page.getByRole('slider', { name: 'Turn Box 1', exact: true })
  await expect(handle).toBeVisible()
  await settled(page)
  const hy = Number(await handle.getAttribute('data-y'))
  // A quarter turn of the finger round the box, clockwise on the screen (north to east): -90° without Fine, -9° with it.
  await dragWithoutHover(page, { x: centre.x, y: hy }, { x: centre.x + (centre.y - hy), y: centre.y })
  await expect(handle).toHaveAttribute('aria-valuenow', '-9')
  const q = await rotationOf(page, id)
  expect(q.y).toBeCloseTo(Math.sin((-4.5 * Math.PI) / 180), turnDigits())
  expect(q.w).toBeCloseTo(Math.cos((-4.5 * Math.PI) / 180), turnDigits())
  expect(q.x).toBeCloseTo(0, 9)
  expect(q.z).toBeCloseTo(0, 9)
  // The readout follows the turn while the finger is down (a quarter circle round the box this time), and goes after.
  await settled(page)
  const hx2 = Number(await handle.getAttribute('data-x'))
  const hy2 = Number(await handle.getAttribute('data-y'))
  const points = quarterTurn(centre, { x: hx2, y: hy2 })
  if (await underDrawer(page, points)) await tuckDrawer(page)
  const held = await holdDrag(page, points[0]!)
  for (const p of points.slice(1)) await held.moveTo(p)
  await expect(page.getByTestId('drag-readout')).toHaveText(/^−9\.\d° · Fine$/)
  await held.release()
  await expect(page.getByTestId('drag-readout')).toHaveCount(0)
})

test('one undo step each: a Fine drag and a Fine turn in the plan', async ({ page }) => {
  const id = await boxInPlan(page)
  await fineOnBox(page, id)
  await settled(page)
  const v = await planView(page)
  const from = await planPoint(page, { x: 1, y: 0, z: 2 })
  await dragWithoutHover(page, from, { x: from.x + 100, y: from.y })
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).not.toBe(1)
  const moved = (await positionOf(page, 'Box 1')).x
  expect(moved).toBeCloseTo(1 + 10 * v.metresPerPixel, 9)
  const handle = page.getByRole('slider', { name: 'Turn Box 1', exact: true })
  await settled(page)
  const centre = await planPoint(page, { x: moved, y: 0, z: 2 })
  const hy = Number(await handle.getAttribute('data-y'))
  await dragWithoutHover(page, { x: centre.x, y: hy }, { x: centre.x + (centre.y - hy), y: centre.y })
  await expect(handle).toHaveAttribute('aria-valuenow', '-9')
  await press(page, 'Undo')
  await expect.poll(async () => rotationOf(page, id)).toEqual({ x: 0, y: 0, z: 0, w: 1 })
  expect((await positionOf(page, 'Box 1')).x).toBe(moved)
  await press(page, 'Undo')
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).toBe(1)
  expect(await rotationOf(page, id)).toEqual({ x: 0, y: 0, z: 0, w: 1 })
})

test('a one-finger drag on empty space pans: the floor point under the finger stays under it', async ({ page }) => {
  await boxInPlan(page)
  const r = await editorRect(page)
  const from = { x: r.x + 120, y: r.y + r.height - 150 }
  const under = await floorAt(page, from)
  const to = { x: from.x + 140, y: from.y - 90 }
  await dragWithoutHover(page, from, to)
  await expect.poll(async () => (await planView(page)).centre.x).not.toBeCloseTo(1, 6)
  const now = await planPoint(page, { x: under.x, y: 0, z: under.z })
  expect(Math.abs(now.x - to.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(now.y - to.y)).toBeLessThanOrEqual(1)
  // Nothing moved, nothing was selected.
  expect(await positionOf(page, 'Box 1')).toEqual({ x: 1, y: 0, z: 2 })
})

test('pinch zooms (and pans) about the fingers; the mouse wheel zooms about the cursor', async ({ page }) => {
  await boxInPlan(page)
  const r = await editorRect(page)
  const before = await planView(page)
  if (test.info().project.name === 'desktop') {
    const at = { x: r.x + r.width * 0.3, y: r.y + r.height * 0.7 }
    const under = await floorAt(page, at)
    await page.mouse.move(at.x, at.y)
    // Towards the user: out (the fit of one box starts at the closest zoom).
    await page.mouse.wheel(0, 240)
    await expect.poll(async () => (await planView(page)).metresPerPixel).toBeGreaterThan(before.metresPerPixel)
    const now = await planPoint(page, { x: under.x, y: 0, z: under.z })
    expect(Math.abs(now.x - at.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(now.y - at.y)).toBeLessThanOrEqual(1)
    return
  }
  const a0 = { x: r.x + r.width * 0.35, y: r.y + r.height * 0.55 }
  const b0 = { x: r.x + r.width * 0.5, y: r.y + r.height * 0.6 }
  const mid0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 }
  const under = await floorAt(page, mid0)
  const f = await fingers(page)
  await f.down(1, a0)
  await f.down(2, b0)
  let a = a0
  let b = b0
  for (let i = 1; i <= 10; i++) {
    // Together (zooming out: the fit of one box starts at the closest zoom) and drifting right and up.
    a = { x: a0.x + 6 * i + 3 * i, y: a0.y + 2 * i - 2 * i }
    b = { x: b0.x - 6 * i + 3 * i, y: b0.y - 2 * i - 2 * i }
    await f.move(1, a)
    await f.move(2, b)
  }
  await f.up(1)
  await f.up(2)
  await f.done()
  const after = await planView(page)
  const spread = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.y - p.y)
  // The touch points reach the page rounded a little (to about 1e-7 of the spread here).
  expect(after.metresPerPixel / ((before.metresPerPixel * spread(a0, b0)) / spread(a, b))).toBeCloseTo(1, 5)
  const now = await planPoint(page, { x: under.x, y: 0, z: under.z })
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  expect(Math.abs(now.x - mid.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(now.y - mid.y)).toBeLessThanOrEqual(1)
  // No ring, no selection, nothing moved.
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await positionOf(page, 'Box 1')).toEqual({ x: 1, y: 0, z: 2 })
})

test('idle in the plan renders no frames', async ({ page }) => {
  await boxInPlan(page)
  await addFromAddButton(page, 'Sphere')
  await settled(page)
  expect(await framesRenderedDuring(page, 90)).toBe(0)
})

test.describe('a held finger in the plan (review focus 1, ruling P4)', () => {
  test('held still on the box: its ring opens, and neither the box nor the view moved', async ({ page }) => {
    await boxInPlan(page)
    const v = await planView(page)
    const centre = await planPoint(page, { x: 1, y: 0, z: 2 })
    // A little wobble (inside the hold's allowance) on touch: it must leave no trace once the hold opens the ring.
    if (test.info().project.name !== 'desktop') {
      const before = await holdCount(page)
      const held = await holdDrag(page, centre)
      await held.moveTo({ x: centre.x + 6, y: centre.y + 3 })
      await expect.poll(() => holdCount(page)).toBeGreaterThan(before)
      await held.release()
    } else {
      await holdAt(page, centre)
    }
    await expect(page.getByRole('menu', { name: 'Box 1', exact: true })).toBeVisible()
    expect(await positionOf(page, 'Box 1')).toEqual({ x: 1, y: 0, z: 2 })
    expect(await planView(page)).toEqual(v)
  })

  test('held still on empty floor: the add ring opens, its Box lands exactly on the floor point held, and the view did not move', async ({ page }) => {
    await boxInPlan(page)
    const v = await planView(page)
    // Empty floor inside the set (the plan frames the whole set: plan-fit design), clear of the box at (1, 2).
    let p = await planPoint(page, { x: -5, y: 0, z: 4 })
    if (test.info().project.name !== 'desktop') {
      const before = await holdCount(page)
      const held = await holdDrag(page, p)
      // The hold picks where the finger is when it fires.
      p = { x: p.x - 5, y: p.y + 4 }
      await held.moveTo(p)
      await expect.poll(() => holdCount(page)).toBeGreaterThan(before)
      await held.release()
    } else {
      await holdAt(page, p)
    }
    const menu = page.getByRole('menu', { name: 'Add', exact: true })
    await expect(menu).toBeVisible()
    expect(await planView(page)).toEqual(v)
    const floor = (await call<{ event: { floorPoint: World } }>(page, 'lastHold')).event.floorPoint
    await activate(page, menu.getByRole('menuitem', { name: 'Box', exact: true }))
    await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === 'Box 2')).toBe(true)
    const placed = await positionOf(page, 'Box 2')
    expect(placed.x).toBeCloseTo(floor.x, 9)
    expect(placed.z).toBeCloseTo(floor.z, 9)
    const drawn = await planPoint(page, placed)
    expect(Math.abs(drawn.x - p.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(drawn.y - p.y)).toBeLessThanOrEqual(1)
  })

  for (const on of ['empty floor', 'the box'] as const) {
    test(`a finger that moves past the allowance before the hold time on ${on} ${on === 'the box' ? 'drags it' : 'pans'}, and no ring opens however long it then rests`, async ({ page }) => {
      await boxInPlan(page)
      await setSnap(page, false)
      await settled(page)
      const v = await planView(page)
      const r = await editorRect(page)
      const from = on === 'the box' ? await planPoint(page, { x: 1, y: 0, z: 2 }) : { x: r.x + 150, y: r.y + r.height - 160 }
      const before = await holdCount(page)
      const held = await holdDrag(page, from)
      await held.moveTo({ x: from.x + 40, y: from.y })
      // The finger now rests well past the hold time: the rest is the gesture under test, not a wait for the app.
      await page.waitForTimeout(900)
      await held.release()
      expect(await holdCount(page)).toBe(before)
      await expect(page.getByRole('menu')).toHaveCount(0)
      if (on === 'the box') {
        await expect.poll(async () => (await positionOf(page, 'Box 1')).x).toBeCloseTo(1 + 40 * v.metresPerPixel, 9)
        expect(await planView(page)).toEqual(v)
      } else {
        await expect.poll(async () => (await planView(page)).centre.x).toBeCloseTo(v.centre.x - 40 * v.metresPerPixel, 9)
        expect(await positionOf(page, 'Box 1')).toEqual({ x: 1, y: 0, z: 2 })
      }
    })
  }
})

test('in the plan, the object ring’s Move and Rotate select the object (no gizmo there) and its rotate handle shows', async ({ page }) => {
  await boxInPlan(page)
  await holdAt(page, await planPoint(page, { x: 1, y: 0, z: 2 }))
  const menu = page.getByRole('menu', { name: 'Box 1', exact: true })
  await activate(page, menu.getByRole('menuitem', { name: 'Rotate', exact: true }))
  await expect(menu).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Turn Box 1', exact: true })).toBeVisible()
})

// Owner checkpoint 2: a Plane stands upright (a backdrop), so from above it is a line with no area that a ray straight down never meets.
test('a standing Plane, a line in the plan, is selected by a tap on its line and moved by dragging it', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Plane')
  await fill(page, 'Position X', '1')
  await fill(page, 'Position Z', '2')
  await tapEmptyScene(page)
  await activate(page, viewRadio(page, 'Plan'))
  await setSnap(page, false)
  await settled(page)
  const id = await nodeIdNamed(page, 'Plane 1')
  const p = await planPoint(page, { x: 1, y: 0, z: 2 })
  // A finger is not exact: a little off the line still picks it.
  await tapAt(page, { x: p.x + 4, y: p.y + 6 })
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(id)
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  const v = await planView(page)
  await dragWithoutHover(page, p, { x: p.x + 100, y: p.y })
  await expect.poll(async () => (await positionOf(page, 'Plane 1')).x).not.toBe(1)
  expect((await positionOf(page, 'Plane 1')).x).toBeCloseTo(1 + 100 * v.metresPerPixel, 9)
})

// Owner checkpoint 2: lights and cameras are added in the plan too. The Plan / 3D choice stays as it is when the stage changes, so the Light
// and Camera stages' add rings work in the plan.
test('in the plan, the Light and Camera stages stay in the plan, and their add rings add a light and a camera there', async ({ page }) => {
  await freshNewLayout(page)
  await activate(page, viewRadio(page, 'Plan'))
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Light', exact: true }))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  await addFromAddButton(page, 'Practical bulb')
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Camera', exact: true }))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  await addFromAddButton(page, 'Camera')
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  const kinds = (await sceneNodes(page)).map((n) => n.kind)
  expect(kinds).toContain('light')
  expect(kinds).toContain('camera')
  // And back in Set, still the plan; 3D chosen there stays 3D in the other stages.
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Set', exact: true }))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  await activate(page, viewRadio(page, '3D'))
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Light', exact: true }))
  await expect(viewRadio(page, '3D')).toHaveAttribute('aria-checked', 'true')
})

// Owner checkpoint 2: a tap on the floor, then the Add button, adds the object where the floor was tapped (marked in the plan meanwhile).
test('a tap on empty floor, then Add, adds the object where the floor was tapped; a cross marks the spot until then', async ({ page }) => {
  // An empty scene in the plan (fitted to its 20 x 20 m bounds), so the spots below are clear of what is added; they are inside the bounds
  // (M3 Task 5b: an object added outside them would be put at their edge).
  await freshNewLayout(page)
  await activate(page, viewRadio(page, 'Plan'))
  await setSnap(page, false)
  await settled(page)
  // Whole pixels: a touch lands on one.
  const at = await planPoint(page, { x: -4, y: 0, z: 3 })
  const spot = { x: Math.round(at.x), y: Math.round(at.y) }
  const floor = await floorAt(page, spot)
  await tapAt(page, spot)
  await expect(page.getByTestId('add-point')).toBeVisible()
  await addFromAddButton(page, 'Sphere')
  // Added there and selected, which clears the mark.
  await expect(page.getByTestId('add-point')).toHaveCount(0)
  const p = await positionOf(page, 'Sphere 1')
  expect(p.x).toBeCloseTo(floor.x, 6)
  expect(p.z).toBeCloseTo(floor.z, 6)
  // And a light from the Light stage's ring goes to the next tapped spot (the tap also deselects the sphere).
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Light', exact: true }))
  const at2 = await planPoint(page, { x: -4, y: 0, z: -3 })
  const spot2 = { x: Math.round(at2.x), y: Math.round(at2.y) }
  const floor2 = await floorAt(page, spot2)
  await tapAt(page, spot2)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await addFromAddButton(page, 'Fresnel spot')
  const l = await positionOf(page, 'Fresnel spot 1')
  expect(l.x).toBeCloseTo(floor2.x, 6)
  expect(l.z).toBeCloseTo(floor2.z, 6)
})

test('a sphere and a cylinder, both circles from above, read differently: the ball darkens towards its rim, the cylinder’s flat top does not', async ({ page }) => {
  await freshNewLayout(page)
  for (const [item, name, x] of [['Sphere', 'Sphere 1', -1], ['Cylinder', 'Cylinder 1', 1]] as const) {
    await addFromAddButton(page, item)
    await fill(page, 'Position X', String(x))
    await fill(page, 'Position Z', '0')
    await expect.poll(async () => (await positionOf(page, name)).x).toBe(x)
  }
  await tapEmptyScene(page)
  await activate(page, viewRadio(page, 'Plan'))
  await settled(page)
  const grey = async (w: World) => (await pixelColour(page, await planPoint(page, w)))[1]
  // Both have a 0.5 m radius: compare the middle with a point 0.35 m out (70% of the radius).
  const ballMiddle = await grey({ x: -1, y: 0, z: 0 })
  const ballOut = await grey({ x: -0.65, y: 0, z: 0 })
  const canMiddle = await grey({ x: 1, y: 0, z: 0 })
  const canOut = await grey({ x: 1.35, y: 0, z: 0 })
  expect(ballMiddle - ballOut).toBeGreaterThanOrEqual(20)
  expect(Math.abs(canMiddle - canOut)).toBeLessThanOrEqual(2)
  expect(Math.abs(ballMiddle - canMiddle)).toBeLessThanOrEqual(3)
})
