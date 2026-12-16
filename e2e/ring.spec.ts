import { type Page } from '@playwright/test'
import { cdpAvailable, holdButton, test, expect, activate, addFromAddButton, editorState, fill, setSnap, framesRenderedDuring, freshNewLayout, gizmoHandleAt, holdAt, holdCount, holdDrag, press, sceneNodes, screenPointOf, settled, tapAt, tapEmptyScene } from './helpers.js'

// M3 Task 1: press-and-hold and the ring, on the stage screen. The plan's review focus: a held
// finger versus an orbit, a ring near an edge, and the desktop right-click.

type Point = { x: number; y: number }
type Vec = { x: number; y: number; z: number }
type Pose = { position: Vec; direction: Vec; rotation: Vec & { w: number }; target: Vec }
type Hold = { pointerId: number; client: Point; nodeId: string | null; floorPoint: Vec | null; button: string }
type Hook = { cameraPose(): Pose | null; lastHold(): { count: number; event: Hold | null } }

const HOLD_MS = 400
const cameraPose = (page: Page) => page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.cameraPose()!)
const lastHold = (page: Page) => page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.lastHold().event)

/** The same view, to rounding: the orbit re-derives the camera from its angles every frame. */
function expectSamePose(a: Pose, b: Pose) {
  for (const k of ['position', 'direction', 'target'] as const) for (const c of ['x', 'y', 'z'] as const) expect(b[k][c], `${k}.${c}`).toBeCloseTo(a[k][c], 6)
  for (const c of ['x', 'y', 'z', 'w'] as const) expect(b.rotation[c], `rotation.${c}`).toBeCloseTo(a.rotation[c], 6)
}
const moved = (a: Pose, b: Pose) => Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z)

async function canvasBox(page: Page) {
  return (await page.locator('canvas').boundingBox())!
}

/** A point on the empty floor in front of the origin (the default view looks down at it). */
async function emptyFloor(page: Page): Promise<Point> {
  const b = await canvasBox(page)
  return { x: b.x + b.width * 0.5, y: b.y + b.height * 0.72 }
}

/** Keeps a pointer down for `ms`, checking every display frame that no hold was taken (the time passing is what is tested). */
async function stayDownWithoutHold(page: Page, ms: number, holdsBefore: number) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    expect(await holdCount(page)).toBe(holdsBefore)
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
  }
}

const ring = (page: Page, name: string) => page.getByRole('menu', { name, exact: true })

test('a hold on empty floor opens the Add ring where the finger was, and the editor camera does not move', async ({ page }) => {
  await freshNewLayout(page)
  const p = await emptyFloor(page)
  const before = await cameraPose(page)
  await holdAt(page, p)
  await expect(ring(page, 'Add')).toBeVisible()
  const hold = (await lastHold(page))!
  expect(hold.nodeId).toBeNull()
  // The floor point is on the floor plane, in front of the origin (the default camera looks at it from +X +Z).
  expect(hold.floorPoint).not.toBeNull()
  expect(hold.floorPoint!.y).toBe(0)
  expect(hold.button).toBe(holdButton(page))
  expectSamePose(before, await cameraPose(page))
  // The open ring is the page's alone: the idle scene draws no frame for it.
  expect(await framesRenderedDuring(page)).toBe(0)
  // Released away from every item, the ring stays open for a tap; the tap picks (the Set stage's add ring: it adds the sphere) and closes it.
  await expect(ring(page, 'Add').getByRole('menuitem')).toHaveText(['Box', 'Sphere', 'Cylinder', 'Plane', 'Wall', 'Import model', 'Grey ball', 'Chrome ball'])
  await activate(page, page.getByRole('menuitem', { name: 'Sphere', exact: true }))
  await expect(ring(page, 'Add')).toHaveCount(0)
  expect((await sceneNodes(page)).map((n) => n.name)).toEqual(['Sphere 1'])
  expectSamePose(before, await cameraPose(page))
})

test('a held finger that wobbles under the allowance opens the ring, and its wobble does not move the view', async ({ page }) => {
  await freshNewLayout(page)
  const p = await emptyFloor(page)
  const before = await cameraPose(page)
  const finger = await holdDrag(page, p)
  await finger.moveTo({ x: p.x + 6, y: p.y + 3 })
  await finger.moveTo({ x: p.x + 2, y: p.y + 7 })
  await expect(ring(page, 'Add')).toBeVisible()
  await finger.release()
  await expect(ring(page, 'Add')).toBeVisible()
  expectSamePose(before, await cameraPose(page))
  const hold = (await lastHold(page))!
  expect(hold.button).toBe(cdpAvailable(page) && test.info().project.name !== 'desktop' ? 'touch' : 'hold-mouse')
  await page.keyboard.press('Escape')
  await expect(ring(page, 'Add')).toHaveCount(0)
})

test('a drag that starts with an 11 px move orbits, and opens no ring however long it stays down', async ({ page }) => {
  await freshNewLayout(page)
  const p = await emptyFloor(page)
  const before = await cameraPose(page)
  const holds = await holdCount(page)
  const finger = await holdDrag(page, p)
  await finger.moveTo({ x: p.x + 11, y: p.y })
  await finger.moveTo({ x: p.x + 60, y: p.y })
  await stayDownWithoutHold(page, HOLD_MS + 300, holds)
  await finger.release()
  await expect(ring(page, 'Add')).toHaveCount(0)
  expect(await holdCount(page)).toBe(holds)
  await expect.poll(async () => moved(before, await cameraPose(page))).toBeGreaterThan(0.05)
})

test('a hold on empty floor deselects, as a tap there does, and its ring adds there', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  expect((await editorState(page)).selectedId).not.toBeNull()
  await settled(page)
  const b = await canvasBox(page)
  await holdAt(page, { x: b.x + b.width * 0.2, y: b.y + b.height * 0.6 })
  await expect(ring(page, 'Add')).toBeVisible()
  expect((await lastHold(page))!.nodeId).toBeNull()
  expect((await editorState(page)).selectedId).toBeNull()
  await activate(page, page.getByRole('menuitem', { name: 'Sphere', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).length).toBe(2)
})

test('a hold (a right-click on desktop) on a gizmo arrow standing over empty floor keeps the selection', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = (await editorState(page)).selectedId!
  // Small, so the arrow reaches well past it on every screen.
  for (const side of ['Width', 'Depth', 'Height']) await fill(page, side, '0.2')
  await settled(page)
  // Out along the arrow, near the last point that still picks it: past the box's edge.
  const o = await screenPointOf(page, id)
  const on = await gizmoHandleAt(page, id, 'X')
  const tip = await page.evaluate(
    ([o, on]) => {
      const hook = (window as unknown as { __lightStudioE2E: { gizmoHandleAtPoint(p: Point): string | null } }).__lightStudioE2E
      const at = (k: number) => ({ x: Math.round(o!.x + (on!.x - o!.x) * k), y: Math.round(o!.y + (on!.y - o!.y) * k) })
      let last = at(1)
      for (let k = 1; k < 4; k += 0.02) if (hook.gizmoHandleAtPoint(at(k)) === 'X') last = at(k - 0.04)
      return last
    },
    [o, on] as const,
  )
  await holdAt(page, tip)
  await expect(page.getByRole('menu')).toBeVisible()
  expect((await lastHold(page))!.nodeId, 'the arrow is held over empty floor, not over the box').toBeNull()
  expect((await editorState(page)).selectedId).toBe(id)
})

test('a light added by a hold on empty floor is aimed at the object nearest it, not at one selected before', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await fill(page, 'Position X', '-4')
  await fill(page, 'Position Z', '-4')
  await addFromAddButton(page, 'Sphere')
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Z', '0')
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Light', exact: true }))
  await settled(page)
  const box = (await sceneNodes(page)).find((n) => n.name === 'Box 1')!
  await tapEmptyScene(page)
  await settled(page)
  await tapAt(page, await screenPointOf(page, box.id))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(box.id)
  await settled(page)
  // Floor in front of the sphere, toward the eye: far from the box.
  await holdAt(page, await emptyFloor(page))
  await activate(page, page.getByRole('menuitem', { name: 'Fresnel spot', exact: true }))
  const x = page.getByLabel('Target X', { exact: true })
  await expect(x).toBeVisible()
  expect(Math.abs(Number(await x.inputValue()))).toBeLessThan(1)
})

test('a hold near the left edge opens a ring wholly inside the editor view, which the lift where it was held does not close', async ({ page }) => {
  await freshNewLayout(page)
  const b = await canvasBox(page)
  await holdAt(page, { x: b.x + 12, y: b.y + b.height / 2 })
  const menu = ring(page, 'Add')
  await expect(menu).toBeVisible()
  const inside = (r: { x: number; y: number; width: number; height: number }) => r.x >= b.x - 0.5 && r.y >= b.y - 0.5 && r.x + r.width <= b.x + b.width + 0.5 && r.y + r.height <= b.y + b.height + 0.5
  expect(inside((await menu.boundingBox())!)).toBe(true)
  const items = menu.locator('[role^="menuitem"]')
  // The Set ring: eight items (rings only add: rings-add-only design, rule 1).
  await expect(items).toHaveCount(8)
  for (let i = 0; i < 8; i++) {
    const r = (await items.nth(i).boundingBox())!
    expect(inside(r), `item ${i} at ${JSON.stringify(r)}`).toBe(true)
    expect(r.width).toBeGreaterThanOrEqual(44)
    expect(r.height).toBeGreaterThanOrEqual(44)
  }
})

test('slide to pick: the held finger moved onto an item and lifted there picks it', async ({ page }) => {
  await freshNewLayout(page)
  const p = await emptyFloor(page)
  const finger = await holdDrag(page, p)
  await expect(ring(page, 'Add')).toBeVisible()
  const item = (await page.getByRole('menuitem', { name: 'Cylinder', exact: true }).boundingBox())!
  await finger.moveTo({ x: item.x + item.width / 2, y: item.y + item.height / 2 })
  await expect(page.getByRole('menuitem', { name: 'Cylinder', exact: true })).toHaveAttribute('data-active', 'true')
  await finger.release()
  await expect(ring(page, 'Add')).toHaveCount(0)
})

test('a hold on an object opens its object ring, named after it', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const name = await page.getByLabel('Name', { exact: true }).inputValue()
  const id = (await editorState(page)).selectedId!
  await tapEmptyScene(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0)
  await settled(page)
  const before = await cameraPose(page)
  await holdAt(page, await screenPointOf(page, id))
  await expect(ring(page, name)).toBeVisible()
  expect((await lastHold(page))!.nodeId).toBe(id)
  expectSamePose(before, await cameraPose(page))
  // The hold neither selected nor deselected anything (its click, if any, was the hold's).
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0)
  // A tap outside closes it, and does nothing else (it lands on the backdrop, not on the scene: nothing is selected).
  const b = await canvasBox(page)
  await tapAt(page, { x: b.x + 30, y: b.y + 30 })
  await expect(ring(page, name)).toHaveCount(0)
  await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0)
})

test('a held finger on a gizmo handle opens a ring, and its wobble neither moves the object nor adds an undo step', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = (await editorState(page)).selectedId!
  // Without snapping, any wobble that reached the object would show: Snap off in the Set ring's snap settings.
  await setSnap(page, false)
  await settled(page)
  const position = async () => Promise.all(['X', 'Y', 'Z'].map((a) => page.getByLabel(`Position ${a}`, { exact: true }).inputValue()))
  const before = await position()
  const p = await gizmoHandleAt(page, id, 'X')
  const finger = await holdDrag(page, p)
  await finger.moveTo({ x: p.x + 7, y: p.y + 2 })
  await expect(page.getByRole('menu')).toBeVisible()
  await finger.release()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  // Still selected (the hold's click was its own), where it was.
  expect(await position()).toEqual(before)
  // The only undo step is the add: undoing it removes the box.
  await press(page, 'Undo')
  await expect.poll(async () => (await sceneNodes(page)).length).toBe(0)
})

test('desktop: a right-click opens the ring and never the browser menu; touch: a long press brings no menu and selects no text', async ({ page }) => {
  await freshNewLayout(page)
  const dialogs: string[] = []
  page.on('dialog', (d) => {
    dialogs.push(d.type())
    void d.dismiss()
  })
  // A listener at the window, in the bubble phase, sees each context menu last: whether anything let the browser show its menu.
  await page.evaluate(() => {
    const w = window as unknown as { contextMenus: boolean[] }
    w.contextMenus = []
    window.addEventListener('contextmenu', (e) => w.contextMenus.push(e.defaultPrevented))
  })
  const contextMenus = () => page.evaluate(() => (window as unknown as { contextMenus: boolean[] }).contextMenus)
  const p = await emptyFloor(page)
  await holdAt(page, p)
  await expect(ring(page, 'Add')).toBeVisible()
  if (test.info().project.name === 'desktop') {
    expect(await contextMenus()).toEqual([true])
    // A right-click on the open ring's backdrop shows no browser menu either.
    await page.mouse.click(p.x + 300, p.y - 200, { button: 'right' })
    expect(await contextMenus()).toEqual([true, true])
  } else {
    // Chromium may or may not send a context menu for a long press; any it sends is prevented.
    expect((await contextMenus()).every((prevented) => prevented)).toBe(true)
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('')
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.light-studio-viewport')!).userSelect)).toBe('none')
  }
  expect(dialogs).toEqual([])
})

test('a hold starts no text selection: a finger held long past the hold and lifted, or a mouse dragged across the open ring\'s backdrop', async ({ page }) => {
  // iPad (owner, checkpoint 1): after a hold the whole screen showed as selected. The ring opens over a backdrop (a page-level layer
  // outside the viewport, whose text selection is off): the selection began there, under the still-held finger.
  await freshNewLayout(page)
  await page.evaluate(() => {
    const w = window as unknown as { selectStarts: string[] }
    w.selectStarts = []
    document.addEventListener('selectstart', (e) => w.selectStarts.push((e.target as Element).outerHTML?.slice(0, 60) ?? (e.target as Node).nodeName), true)
  })
  const p = await emptyFloor(page)
  if (test.info().project.name === 'desktop') {
    await page.mouse.click(p.x, p.y, { button: 'right' })
    await expect(ring(page, 'Add')).toBeVisible()
    const b = await canvasBox(page)
    await page.mouse.move(b.x + 30, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + 200, b.y + b.height / 2 + 40, { steps: 8 })
    await page.mouse.up()
  } else {
    const finger = await holdDrag(page, p)
    await expect(ring(page, 'Add')).toBeVisible()
    // Held on well past the system's own long press (Chromium's is about 500 ms, the iPad's longer).
    await page.waitForTimeout(1500)
    await finger.release()
  }
  expect(await page.evaluate(() => (window as unknown as { selectStarts: string[] }).selectStarts)).toEqual([])
  expect(await page.evaluate(() => window.getSelection()?.type ?? 'None')).toBe('None')
})
