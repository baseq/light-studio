import { type Page } from '@playwright/test'
import {
  test,
  expect,
  activate,
  addFromAddButton,
  dragWithoutHover,
  editorState,
  freshNewLayout,
  luminanceAtWorld,
  nodeIdNamed,
  press,
  requireFloatTargets,
  savedToStorage,
  sceneNodes,
  setFine,
  settled,
  tapAt,
  uncheck,
} from './helpers.js'

// M3 Task 5: walls drawn in the plan (spec 7.5), standing in 3D and casting shadows (7.8), with their corners and middles edited in the
// plan; scene version 7.

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
type Floor = { x: number; z: number }
type Wall = { start: Floor; end: Floor; height: number; thickness: number }
/** Calls a method of the browser hook (`/?e2e`) with arguments. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>

const planPoint = (page: Page, w: World) => call<Point>(page, 'planPointAtWorld', w)
const wallOf = (page: Page, id: string) => call<Wall | null>(page, 'wall', id)
const worldBox = (page: Page, id: string) => call<{ min: World; max: World } | null>(page, 'nodeWorldBox', id)
const walls = async (page: Page) => (await sceneNodes(page)).filter((n) => n.kind === 'wall')
const radio = (page: Page, group: 'View' | 'Stage', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const banner = (page: Page) => page.getByRole('status').filter({ hasText: 'Drawing walls · double-tap to finish' })

/** Expects a floor point within 3 cm of where it was aimed at (a drag lands on whole or fractional page pixels, a few millimetres apart). */
function expectNear(got: Floor, want: Floor, metres = 0.03) {
  expect(Math.abs(got.x - want.x), `x ${got.x} vs ${want.x}`).toBeLessThan(metres)
  expect(Math.abs(got.z - want.z), `z ${got.z} vs ${want.z}`).toBeLessThan(metres)
}

/**
 * An empty scene (Snap off, as by default: walls keep their own 15 degree snapping whatever it, ruling R5), "Wall" from the Set ring (wall mode, in the plan), then an L: a drag from (2, -1) to (-1, -1) draws Wall 1 (the north wall),
 * and a tap at (-1, 2) continues the chain with Wall 2 (the west wall) from its end. Wall mode is left on. Returns the walls' ids.
 */
async function drawL(page: Page): Promise<{ a: string; b: string }> {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Wall')
  await expect(banner(page)).toBeVisible()
  await expect(radio(page, 'View', 'Plan')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  const from = await planPoint(page, { x: 2, y: 0, z: -1 })
  const corner = await planPoint(page, { x: -1, y: 0, z: -1 })
  await dragWithoutHover(page, from, corner)
  await expect.poll(async () => (await walls(page)).length).toBe(1)
  const end = await planPoint(page, { x: -1, y: 0, z: 2 })
  await tapAt(page, end)
  await expect.poll(async () => (await walls(page)).length).toBe(2)
  return { a: await nodeIdNamed(page, 'Wall 1'), b: await nodeIdNamed(page, 'Wall 2') }
}

test('draws an L of two walls in the plan, joined at the corner; a double-tap ends wall mode; both stand on the floor in 3D', async ({ page }) => {
  const { a, b } = await drawL(page)
  const wa = (await wallOf(page, a))!
  const wb = (await wallOf(page, b))!
  expectNear(wa.start, { x: 2, z: -1 })
  expectNear(wa.end, { x: -1, z: -1 })
  // Walls snap to 15 degrees whatever the Snap toggle (ruling R5): the first wall is drawn level (a multiple of 15 degrees), the second continues exactly from its end, at a right angle.
  expect(wa.end.z).toBeCloseTo(wa.start.z, 9)
  expect(wb.start).toEqual(wa.end)
  expectNear(wb.end, { x: -1, z: 2 })
  expect(wb.end.x).toBeCloseTo(wb.start.x, 9)
  expect([wa.height, wa.thickness]).toEqual([2.5, 0.1])
  // Nothing was selected while drawing.
  expect((await editorState(page)).selectedId).toBeNull()

  // A double-tap ends wall mode (its first tap, on the chain's own end, adds nothing).
  const end = await planPoint(page, { x: wb.end.x, y: 0, z: wb.end.z })
  await tapAt(page, end)
  await tapAt(page, end)
  await expect(banner(page)).toHaveCount(0)
  expect((await walls(page)).length).toBe(2)

  // In 3D both stand on the floor, 2.5 m tall, 10 cm thick, reaching past the corner.
  await activate(page, radio(page, 'View', '3D'))
  await expect(radio(page, 'View', '3D')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  for (const [id, w] of [[a, wa], [b, wb]] as const) {
    const box = (await worldBox(page, id))!
    expect(box.min.y).toBeCloseTo(0, 6)
    expect(box.max.y).toBeCloseTo(2.5, 6)
    const along = w === wa ? box.max.x - box.min.x : box.max.z - box.min.z
    const across = w === wa ? box.max.z - box.min.z : box.max.x - box.min.x
    // Each is drawn half its thickness past the shared corner, so the L closes with no notch.
    expect(along).toBeCloseTo(Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z) + 0.05, 6)
    expect(across).toBeCloseTo(0.1, 6)
  }
})

test('in wall mode a held finger (or a right-click) opens no ring, a tap neither selects nor marks the add point, and Done ends it', async ({ page }) => {
  const { a } = await drawL(page)
  // Away from the walls (a finger held still there is a tap for the wall tool: it continues the chain).
  const held = await planPoint(page, { x: 3, y: 0, z: 3 })
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0)
  if (touch) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: held.x, y: held.y, id: 1 }] })
    // Held still for longer than a hold takes (400 ms): the time the finger stays down is the gesture itself.
    const start = Date.now()
    await expect.poll(() => Date.now() - start >= 700, { intervals: [50] }).toBe(true)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await page.mouse.click(held.x, held.y, { button: 'right' })
  }
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(await call<{ count: number }>(page, 'lastHold')).toMatchObject({ count: 0 })
  // A tap on the floor: no selection, no add point (it continues the chain).
  const count = (await walls(page)).length
  await tapAt(page, await planPoint(page, { x: 3, y: 0, z: -2 }))
  await expect.poll(async () => (await walls(page)).length).toBe(count + 1)
  await expect(page.getByTestId('add-point')).toHaveCount(0)
  expect((await editorState(page)).selectedId).toBeNull()
  await activate(page, page.getByRole('button', { name: 'Done', exact: true }))
  await expect(banner(page)).toHaveCount(0)
  // Out of wall mode, a tap on Wall 1 selects it and shows its corner handles.
  await tapAt(page, await planPoint(page, { x: 0.5, y: 0, z: -1 }))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(a)
  await expect(page.getByRole('button', { name: 'Corner of Wall 1 at its end', exact: true })).toBeVisible()
})

test('a light outside the L does not light the floor inside its corner: the wall casts a shadow there (Lit view)', async ({ page }) => {
  const { b } = await drawL(page)
  // The Light stage ends wall mode. A bulb 2 m up at (-3, 0.5), west of the west wall (Wall 2), from the Add button at a tapped floor point.
  await activate(page, radio(page, 'Stage', 'Light'))
  await expect(banner(page)).toHaveCount(0)
  await settled(page)
  await tapAt(page, await planPoint(page, { x: -3, y: 0, z: 0.5 }))
  await expect(page.getByTestId('add-point')).toBeVisible()
  await addFromAddButton(page, 'Practical bulb')
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === 'Practical bulb 1')).toBe(true)
  const bulb = (await sceneNodes(page)).find((n) => n.name === 'Practical bulb 1')!.position
  expectNear(bulb, { x: -3, z: 0.5 })
  expect(bulb.y).toBe(2)
  await activate(page, radio(page, 'View', '3D'))
  await expect(radio(page, 'View', '3D')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  // Inside the corner: the line from the bulb to (-0.5, 0, -0.5) meets the west wall 0.4 m above the floor.
  const inside = { x: -0.5, y: 0, z: -0.5 }
  const shadowed = await luminanceAtWorld(page, inside)
  requireFloatTargets(shadowed === null)
  // The same pixel with the west wall hidden.
  await activate(page, page.getByRole('button', { name: 'Objects', exact: true }))
  await activate(page, page.getByRole('treeitem', { name: 'Wall 2', exact: true }))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(b)
  await uncheck(page, 'Visible')
  await settled(page)
  const lit = (await luminanceAtWorld(page, inside))!
  expect(lit).toBeGreaterThan(0)
  expect(shadowed!).toBeLessThan(lit * 0.25)
})

test('dragging the shared corner in the plan moves both walls, in one undo step', async ({ page }) => {
  const { a, b } = await drawL(page)
  await activate(page, page.getByRole('button', { name: 'Done', exact: true }))
  await settled(page)
  const before = { a: (await wallOf(page, a))!, b: (await wallOf(page, b))! }
  await tapAt(page, await planPoint(page, { x: 0.5, y: 0, z: -1 }))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(a)
  // Fine frees the corner's angle (it snaps to 15 degrees from the wall's other end otherwise, whatever Snap: ruling R5).
  await setFine(page, true)
  // The settings drawer opened with the selection: the corner (-1, -1) is on the plan's left, clear of it.
  const handle = page.getByRole('button', { name: 'Corner of Wall 1 at its end', exact: true })
  await expect(handle).toBeVisible()
  const from = { x: Number(await handle.getAttribute('data-x')), y: Number(await handle.getAttribute('data-y')) }
  const mpp = (await call<{ metresPerPixel: number }>(page, 'planZoom')).metresPerPixel
  await dragWithoutHover(page, from, { x: from.x - 50, y: from.y - 40 })
  await expect.poll(async () => (await wallOf(page, a))!.end.x).toBeLessThan(before.a.end.x - 0.1)
  const wa = (await wallOf(page, a))!
  const wb = (await wallOf(page, b))!
  expectNear(wa.end, { x: before.a.end.x - 50 * mpp, z: before.a.end.z - 40 * mpp }, 0.02)
  // Both follow: the corner is still shared; the far ends stay.
  expect(wb.start).toEqual(wa.end)
  expect(wa.start).toEqual(before.a.start)
  expect(wb.end).toEqual(before.b.end)
  await press(page, 'Undo')
  await expect.poll(async () => (await wallOf(page, a))!.end).toEqual(before.a.end)
  expect((await wallOf(page, b))!.start).toEqual(before.b.start)
})

test('dragging a wall’s middle in the plan moves the whole wall and detaches it from its neighbour, in one undo step', async ({ page }) => {
  const { a, b } = await drawL(page)
  await activate(page, page.getByRole('button', { name: 'Done', exact: true }))
  await settled(page)
  const before = { a: (await wallOf(page, a))!, b: (await wallOf(page, b))! }
  const middle = await planPoint(page, { x: -1, y: 0, z: 1 })
  await dragWithoutHover(page, middle, { x: middle.x - 60, y: middle.y })
  await expect.poll(async () => (await wallOf(page, b))!.start.x).toBeLessThan(before.b.start.x - 0.1)
  const wb = (await wallOf(page, b))!
  expect(wb.start.z).toBeCloseTo(before.b.start.z, 9)
  expect(wb.end.x - wb.start.x).toBeCloseTo(before.b.end.x - before.b.start.x, 9)
  expect(await wallOf(page, a)).toEqual(before.a)
  await press(page, 'Undo')
  await expect.poll(async () => await wallOf(page, b)).toEqual(before.b)
})

test('with Fine on, a wall is drawn at the angle dragged; its end still snaps onto another wall’s end (ruling R5)', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Wall')
  await expect(banner(page)).toBeVisible()
  // The Transform bar shows while drawing, with nothing selected (ruling R12): Fine from it.
  await setFine(page, true)
  expect((await editorState(page)).selectedId).toBeNull()
  await settled(page)
  // 3 m west and 0.5 m south: 9.5 degrees off the line, which a 15 degree snap would make level.
  await dragWithoutHover(page, await planPoint(page, { x: 2, y: 0, z: -1 }), await planPoint(page, { x: -1, y: 0, z: -0.5 }))
  await expect.poll(async () => (await walls(page)).length).toBe(1)
  const w1 = (await wallOf(page, await nodeIdNamed(page, 'Wall 1')))!
  expectNear(w1.start, { x: 2, z: -1 })
  expectNear(w1.end, { x: -1, z: -0.5 })
  // A second wall dragged to within 15 cm of the first one's start joins it exactly.
  await dragWithoutHover(page, await planPoint(page, { x: 2, y: 0, z: 2 }), await planPoint(page, { x: 2.08, y: 0, z: -0.93 }))
  await expect.poll(async () => (await walls(page)).length).toBe(2)
  expect((await wallOf(page, await nodeIdNamed(page, 'Wall 2')))!.end).toEqual(w1.start)
})

test('in wall mode the Transform bar shows with nothing selected, clear of the banner and its Done, in landscape and portrait (ruling R12)', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Wall')
  await expect(banner(page)).toBeVisible()
  const landscape = page.viewportSize()!
  const sizes = [landscape, { width: landscape.height, height: landscape.width }]
  for (const size of sizes) {
    await page.setViewportSize(size)
    const bar = page.getByRole('group', { name: 'Transform', exact: true })
    await expect(bar).toBeVisible()
    await settled(page)
    const b = (await bar.boundingBox())!
    const name = `${size.width} x ${size.height}`
    for (const other of [banner(page), page.getByRole('button', { name: 'Done', exact: true }), page.getByRole('button', { name: 'Add', exact: true })]) {
      const o = (await other.boundingBox())!
      const apart = b.x + b.width <= o.x || o.x + o.width <= b.x || b.y + b.height <= o.y || o.y + o.height <= b.y
      expect(apart, `${name}: the bar ${JSON.stringify(b)} overlaps ${JSON.stringify(o)}`).toBe(true)
    }
    // Inside the window.
    expect(b.x, name).toBeGreaterThanOrEqual(0)
    expect(b.y, name).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width, name).toBeLessThanOrEqual(size.width)
    expect(b.y + b.height, name).toBeLessThanOrEqual(size.height)
  }
  // Done ends wall mode, and with nothing selected the bar goes.
  await activate(page, page.getByRole('button', { name: 'Done', exact: true }))
  await expect(page.getByRole('group', { name: 'Transform', exact: true })).toHaveCount(0)
})

test('walls are saved and come back on a reload', async ({ page }) => {
  const { a, b } = await drawL(page)
  await activate(page, page.getByRole('button', { name: 'Done', exact: true }))
  const before = { a: await wallOf(page, a), b: await wallOf(page, b) }
  await savedToStorage(page)
  await page.reload()
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await expect.poll(async () => (await walls(page)).map((w) => w.name).sort()).toEqual(['Wall 1', 'Wall 2'])
  expect(await wallOf(page, a)).toEqual(before.a)
  expect(await wallOf(page, b)).toEqual(before.b)
})
