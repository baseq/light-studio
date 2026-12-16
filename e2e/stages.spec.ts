import { type Locator, type Page } from '@playwright/test'
import {
  onePointer,
  test,
  expect,
  activate,
  addFromAddButton,
  editorState,
  fill,
  framesRenderedDuring,
  freshNewLayout,
  holdAt,
  nodeIdNamed,
  press,
  sceneNodes,
  sceneMenuButton,
  screenPointOf,
  settled,
  setSnap,
  tapAt,
  tapEmptyScene,
  optionsMenu,
  pickOption,
} from './helpers.js'

// M3 Task 2: the stage screen (the only screen since Task 7): the stage switch, the rings wired to today's actions and the settings drawer.

type Point = { x: number; y: number }
type Vec = { x: number; y: number; z: number }
type Hook = { lastHold(): { count: number; event: { floorPoint: Vec | null; nodeId: string | null } | null } }

const lastFloorPoint = async (page: Page): Promise<Vec> => (await page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.lastHold().event!.floorPoint))!
const ring = (page: Page, name: string) => page.getByRole('menu', { name, exact: true })
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Settings', exact: true })
const stageRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name, exact: true })
/** Every item of a ring, plain actions and settings alike. */
const ringItems = (menu: Locator) => menu.locator('[role^="menuitem"]')

/** A quick swipe 150 px to the right starting on `target` (a finger on touch projects, the mouse on desktop), let go while moving. */
async function swipeRight(page: Page, target: Locator) {
  await drawerAtRest(page)
  const box = (await target.boundingBox())!
  const from = { x: box.x + 30, y: box.y + box.height / 2 }
  if (test.info().project.name === 'desktop') {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 150, from.y + 4, { steps: 10 })
    await page.mouse.up()
    return
  }
  const finger = await onePointer(page)
  await finger.down(from)
  for (let i = 1; i <= 10; i++) await finger.move({ x: from.x + 15 * i, y: from.y + 0.4 * i })
  await finger.up()
}

/** Waits until the drawer has finished sliding in (its box is then where it stays). */
async function drawerAtRest(page: Page) {
  await drawer(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
}

/** The drawer, the Add button and the Transform bar at rest: over a bottom sheet the Add button and the bar slide up with it (200 ms). */
async function bottomControlsAtRest(page: Page) {
  await drawerAtRest(page)
  await page.getByRole('button', { name: 'Add', exact: true }).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await page.getByRole('group', { name: 'Transform', exact: true }).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
}

async function canvasBox(page: Page) {
  return (await page.locator('canvas').boundingBox())!
}

/** A point of the canvas, as fractions of its size. */
async function at(page: Page, fx: number, fy: number): Promise<Point> {
  const b = await canvasBox(page)
  return { x: b.x + b.width * fx, y: b.y + b.height * fy }
}

/** A point of the editor view, as fractions of its rectangle (the Camera stage shows it as the inset at the bottom left, M3 Task 6). */
async function inEditor(page: Page, fx: number, fy: number): Promise<Point> {
  const e = (await page.evaluate(() => (window as unknown as { __lightStudioE2E: { viewRects(): { editor: { x: number; y: number; width: number; height: number } } } }).__lightStudioE2E.viewRects())).editor
  return { x: e.x + e.width * fx, y: e.y + e.height * fy }
}

/** Closes an open ring with a tap outside it (on its backdrop), in the canvas's left middle. */
async function closeRing(page: Page) {
  await tapAt(page, await at(page, 0.04, 0.5))
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** Holds on empty floor at `p` and picks `item` on the add ring that opens; returns where the hold met the floor. */
async function holdAndAdd(page: Page, p: Point, item: string): Promise<Vec> {
  await holdAt(page, p)
  const menu = ring(page, 'Add')
  await expect(menu).toBeVisible()
  const floor = await lastFloorPoint(page)
  await activate(page, menu.getByRole('menuitem', { name: item, exact: true }))
  await expect(menu).toHaveCount(0)
  return floor
}

async function nodeNamed(page: Page, name: string) {
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === name)).toBe(true)
  return (await sceneNodes(page)).find((n) => n.name === name)!
}

function expectAt(p: Vec, want: Vec) {
  expect(p.x).toBeCloseTo(want.x, 5)
  expect(p.y).toBeCloseTo(want.y, 5)
  expect(p.z).toBeCloseTo(want.z, 5)
}

/** Interactive controls on the page smaller than 44 by 44 CSS px (controls not rendered at all, such as the hidden file picker, are skipped). */
function smallControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [role="radio"], [role^="menuitem"], [role="treeitem"], [role="slider"]')) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      if (getComputedStyle(el).visibility === 'hidden') continue
      if (r.width < 44 - 0.5 || r.height < 44 - 0.5) out.push(`${el.tagName.toLowerCase()} "${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30)}" ${r.width.toFixed(1)} x ${r.height.toFixed(1)}`)
    }
    return out
  })
}

test('adds a box, a Fresnel and a camera through holds, each over the floor point it was held at', async ({ page }) => {
  await freshNewLayout(page)
  const boxAt = await holdAndAdd(page, await at(page, 0.5, 0.72), 'Box')
  expectAt((await nodeNamed(page, 'Box 1')).position, { x: boxAt.x, y: 0.5, z: boxAt.z })
  await expect(drawer(page).getByLabel('Name', { exact: true })).toHaveValue('Box 1')

  await tapEmptyScene(page)
  await activate(page, stageRadio(page, 'Light'))
  const lightAt = await holdAndAdd(page, await at(page, 0.28, 0.86), 'Fresnel spot')
  expectAt((await nodeNamed(page, 'Fresnel spot 1')).position, { x: lightAt.x, y: 2, z: lightAt.z })

  await tapEmptyScene(page)
  await activate(page, stageRadio(page, 'Camera'))
  // In the editor, which the Camera stage shows as the inset (M3 Task 6).
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __lightStudioE2E: { viewRects(): { arrangement: string | null } } }).__lightStudioE2E.viewRects())).arrangement).toBe('inset')
  const cameraAt = await holdAndAdd(page, await inEditor(page, 0.25, 0.85), 'Camera')
  expectAt((await nodeNamed(page, 'Camera 1')).position, { x: cameraAt.x, y: 1.6, z: cameraAt.z })
  expect((await editorState(page)).selectedId).toBe(await nodeIdNamed(page, 'Camera 1'))
})

test('adds a box, a Fresnel and a camera through the Add button, at the default places (the origin; a light 2 m up; a camera at 1.6 m)', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  expectAt((await nodeNamed(page, 'Box 1')).position, { x: 0, y: 0.5, z: 0 })
  await activate(page, stageRadio(page, 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  expectAt((await nodeNamed(page, 'Fresnel spot 1')).position, { x: 0, y: 2, z: 0 })
  await activate(page, stageRadio(page, 'Camera'))
  await addFromAddButton(page, 'Camera')
  const camera = await nodeNamed(page, 'Camera 1')
  expect(camera.position.y).toBeCloseTo(1.6, 5)
  // Three adds, three undo steps.
  for (const n of [2, 1, 0]) {
    await press(page, 'Undo')
    await expect.poll(async () => (await sceneNodes(page)).length).toBe(n)
  }
})

test('the drawer: a box’s colour changed there; tucked away by its handle and by a swipe, the selection stays; it comes back', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = await nodeIdNamed(page, 'Box 1')
  await expect(drawer(page)).toBeVisible()
  await fill(page, 'Colour', '#ff0000')
  await expect.poll(async () => (await nodeNamed(page, 'Box 1')).color).toBe('#ff0000')

  await activate(page, page.getByRole('button', { name: 'Tuck settings away', exact: true }))
  await expect(drawer(page)).toHaveCount(0)
  expect(await editorState(page)).toMatchObject({ selectedId: id, drawer: 'closed' })
  await activate(page, page.getByRole('button', { name: 'Settings', exact: true }))
  await expect(drawer(page).getByLabel('Colour', { exact: true })).toHaveValue('#ff0000')

  // A swipe to the right on the drawer's head: the drawer follows and, let go past the threshold, tucks away. The tap straight after it
  // (deselecting) still works: a swipe let go while moving makes no fling for the tap to stop.
  await swipeRight(page, drawer(page).getByTestId('drawer-header'))
  await expect(drawer(page)).toHaveCount(0)
  expect((await editorState(page)).selectedId).toBe(id)
  await tapEmptyScene(page)
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0)
  // Selecting again brings it back.
  await settled(page)
  await tapAt(page, await screenPointOf(page, id))
  await expect(drawer(page).getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  // A swipe on its body (not on a field) tucks it away too.
  await swipeRight(page, drawer(page).getByText('Position (m)', { exact: true }))
  await expect(drawer(page)).toHaveCount(0)
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await tapAt(page, await screenPointOf(page, id))
  await expect(drawer(page)).toBeVisible()
  // The drawer open and nothing changing: no frame is drawn.
  await settled(page)
  expect(await framesRenderedDuring(page)).toBe(0)
})

test('a hold on the box: Duplicate, then Delete, each one undo step', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = await nodeIdNamed(page, 'Box 1')
  await tapEmptyScene(page)
  await expect(drawer(page)).toHaveCount(0)
  await settled(page)

  await holdAt(page, await screenPointOf(page, id))
  await activate(page, ring(page, 'Box 1').getByRole('menuitem', { name: 'Duplicate', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).map((n) => n.name).sort()).toEqual(['Box 1', 'Box 1 copy'])
  // The copy is selected, its settings in the drawer.
  await expect(drawer(page).getByLabel('Name', { exact: true })).toHaveValue('Box 1 copy')
  await press(page, 'Undo')
  await expect.poll(async () => (await sceneNodes(page)).map((n) => n.name)).toEqual(['Box 1'])

  await settled(page)
  await holdAt(page, await screenPointOf(page, id))
  await activate(page, ring(page, 'Box 1').getByRole('menuitem', { name: 'Delete', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).length).toBe(0)
  await press(page, 'Undo')
  await expect.poll(async () => (await sceneNodes(page)).map((n) => n.name)).toEqual(['Box 1'])
})

test('each stage’s rings: the add rings in the spec’s order (adding only), the Options menus, and the object rings of a light and a camera', async ({ page }) => {
  await freshNewLayout(page)
  const want = {
    Set: ['Box', 'Sphere', 'Cylinder', 'Plane', 'Wall', 'Import model', 'Grey ball', 'Chrome ball'],
    Light: ['Sun', 'Moon', 'Fresnel spot', 'Monolight', 'Large soft box', 'Small LED panel', 'Practical bulb', 'Bounce board', 'Flag', 'Diffusion frame'],
    Camera: ['Camera'],
  }
  const options = {
    Set: ['Snap settings'],
    Light: ['Layout view', 'Lit view', 'Clay view', 'Environment', 'Snap settings'],
    Camera: ['Editor view', 'Camera view', 'Split view', 'Inset view', 'Depth of field', 'False colour', 'Frame guides', 'Quality'],
  }
  for (const [stage, items] of Object.entries(want)) {
    await activate(page, stageRadio(page, stage))
    await expect(stageRadio(page, stage)).toHaveAttribute('aria-checked', 'true')
    // The Add button and a hold on empty floor open the same ring (the Camera stage's Add button adds a camera at once: no ring).
    if (stage !== 'Camera') {
      await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
      await expect(ringItems(ring(page, 'Add'))).toHaveText(items)
      await closeRing(page)
    }
    // The Camera stage opens with the editor inset at the bottom left (M3 Task 6): the hold goes there, once the layout has settled into it.
    if (stage === 'Camera')
      await expect.poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { viewRects(): { inset?: string } } }).__lightStudioE2E.viewRects().inset)).toBe('editor')
    await holdAt(page, stage === 'Camera' ? await inEditor(page, 0.5, 0.7) : await at(page, 0.5, 0.72))
    await expect(ringItems(ring(page, 'Add'))).toHaveText(items)
    await closeRing(page)
    await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
    await expect(ringItems(optionsMenu(page))).toHaveText(options[stage as keyof typeof options])
    await page.keyboard.press('Escape')
    await expect(optionsMenu(page)).toHaveCount(0)
  }

  await activate(page, stageRadio(page, 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  const light = await nodeIdNamed(page, 'Fresnel spot 1')
  await tapEmptyScene(page)
  await settled(page)
  await holdAt(page, await screenPointOf(page, light))
  await expect(ringItems(ring(page, 'Fresnel spot 1'))).toHaveText(['Move', 'Rotate', 'Release aim', 'Duplicate', 'Delete', 'Hide', 'Settings', 'Add here'])
  await closeRing(page)

  await activate(page, stageRadio(page, 'Camera'))
  await addFromAddButton(page, 'Camera')
  const camera = await nodeIdNamed(page, 'Camera 1')
  await tapEmptyScene(page)
  await settled(page)
  await holdAt(page, await screenPointOf(page, camera))
  await expect(ringItems(ring(page, 'Camera 1'))).toHaveText(['Move', 'Rotate', 'Release aim', 'Duplicate', 'Delete', 'Hide', 'Settings', 'Look through', 'Add here'])
  // Look through: the camera view is already shown (the Camera stage's inset, M3 Task 6) and stays as it is.
  await activate(page, ring(page, 'Camera 1').getByRole('menuitemcheckbox', { name: 'Look through', exact: true }))
  await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
  await expect(optionsMenu(page).getByRole('menuitemcheckbox', { name: 'Inset view', exact: true })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
})

test('every interactive control on the page is at least 44 by 44 px, in every stage, with the drawer, a ring, the object list and the scene menu open', async ({ page }) => {
  await freshNewLayout(page)
  const check = async (state: string) => expect(await smallControls(page), state).toEqual([])
  await check('the empty Set stage')
  await addFromAddButton(page, 'Box')
  await expect(drawer(page)).toBeVisible()
  await check('a box in the drawer')
  await activate(page, page.getByRole('button', { name: 'Objects', exact: true }))
  await expect(page.getByRole('tree', { name: 'Hierarchy' })).toBeVisible()
  await check('the object list')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tree', { name: 'Hierarchy' })).toHaveCount(0)
  await activate(page, sceneMenuButton(page))
  await expect(page.getByRole('button', { name: 'New scene', exact: true })).toBeVisible()
  await check('the scene menu')
  await page.keyboard.press('Escape')

  await activate(page, stageRadio(page, 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  await expect(drawer(page).getByLabel('Name', { exact: true })).toHaveValue('Fresnel spot 1')
  await check('a light in the drawer')
  await tapEmptyScene(page)
  await activate(page, page.getByRole('button', { name: 'Environment', exact: true }))
  await expect(drawer(page).getByRole('region', { name: 'Environment panel' })).toBeVisible()
  await check('the environment in the drawer')

  await activate(page, stageRadio(page, 'Camera'))
  await addFromAddButton(page, 'Camera')
  await expect(drawer(page).getByRole('group', { name: 'Camera', exact: true })).toBeVisible()
  await check('a camera in the drawer')
  await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
  await expect(optionsMenu(page)).toBeVisible()
  await check('the Camera stage’s Options menu')
  await activate(page, optionsMenu(page).getByRole('menuitem', { name: 'Quality', exact: true }))
  await expect(page.getByRole('dialog', { name: 'Quality settings' })).toBeVisible()
  await check('the quality settings')
  await activate(page, page.getByRole('button', { name: 'Close quality', exact: true }))
  await activate(page, stageRadio(page, 'Set'))
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await expect(ring(page, 'Add')).toBeVisible()
  await check('the Set stage’s add ring')
  await closeRing(page)
  await pickOption(page, 'Snap settings')
  await expect(page.getByRole('region', { name: 'Snap settings' })).toBeVisible()
  await check('the snap settings')
})

test('the Snap settings: snapping off and on, and the move and rotate steps, from the Set stage’s Options', async ({ page }) => {
  await freshNewLayout(page)
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  await pickOption(page, 'Snap settings')
  const sheet = page.getByRole('region', { name: 'Snap settings', exact: true })
  await activate(page, sheet.getByRole('button', { name: 'Snap', exact: true }))
  await expect(sheet.getByRole('button', { name: 'Snap', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await sheet.getByLabel('Move step', { exact: true }).selectOption('0.5')
  await sheet.getByLabel('Rotate step', { exact: true }).selectOption('45')
  // A tap outside closes them, and the choices stay.
  await tapAt(page, await at(page, 0.04, 0.5))
  await expect(sheet).toHaveCount(0)
  await pickOption(page, 'Snap settings')
  await expect(sheet.getByRole('button', { name: 'Snap', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(sheet.getByLabel('Move step', { exact: true })).toHaveValue('0.5')
  await expect(sheet.getByLabel('Rotate step', { exact: true })).toHaveValue('45')
  // And on again from there.
  await activate(page, sheet.getByRole('button', { name: 'Snap', exact: true }))
  await expect(sheet.getByRole('button', { name: 'Snap', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('a ring held next to the open drawer lies wholly left of it (the review focus)', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await drawerAtRest(page)
  const d = (await drawer(page).boundingBox())!
  const b = await canvasBox(page)
  // Held on the object itself, moved close to the drawer: a hold on empty floor would deselect, which closes the drawer (owner decision 2026-12-16).
  const id = (await editorState(page)).selectedId!
  let at = await screenPointOf(page, id)
  for (const away of [0.5, 1, 1.5, 2, 2.5, 3]) {
    if (d.x - at.x < 100) break
    await fill(page, 'Position X', String(away))
    await fill(page, 'Position Z', String(-away))
    await settled(page)
    at = await screenPointOf(page, id)
  }
  expect(d.x - at.x, 'the box stands close to the drawer, left of it').toBeGreaterThan(0)
  expect(d.x - at.x, 'the box stands close to the drawer, left of it').toBeLessThan(100)
  await holdAt(page, at)
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const r = (await menu.boundingBox())!
  expect(r.x + r.width).toBeLessThanOrEqual(d.x + 0.5)
  expect(r.x).toBeGreaterThanOrEqual(b.x - 0.5)
  expect(r.y + r.height).toBeLessThanOrEqual(b.y + b.height + 0.5)
  for (const item of await menu.locator('[role^="menuitem"]').all()) {
    const i = (await item.boundingBox())!
    expect(i.x + i.width, await item.textContent() ?? '').toBeLessThanOrEqual(d.x + 0.5)
  }
  // The drawer is still open beside it.
  await expect(drawer(page)).toBeVisible()
})

test('old links and an old stored choice open the stage screen: ?layout=new, ?layout=classic and any other value, with no error; the scene menu offers no layout', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await freshNewLayout(page)
  // The layout choice the classic screen's scene menu stored on a device is ignored.
  await page.evaluate(() => localStorage.setItem('light-studio:layout', 'classic'))
  for (const query of ['', '&layout=new', '&layout=classic', '&layout=anything']) {
    await page.goto(`/?e2e${query}`)
    await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
    await expect(page.getByRole('radiogroup', { name: 'Stage', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeVisible()
    await expect(page.getByRole('toolbar')).toHaveCount(0)
  }
  await activate(page, sceneMenuButton(page))
  await expect(page.getByRole('button', { name: 'New scene', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Use the .* layout$/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

for (const orientation of ['landscape', 'portrait'] as const) {
  test(`${orientation}: the top controls, the drawer, its handle and the Add button never overlap`, async ({ page }) => {
    const v = page.viewportSize()!
    if (orientation === 'portrait') await page.setViewportSize({ width: Math.min(v.width, v.height), height: Math.max(v.width, v.height) })
    await freshNewLayout(page)
    await addFromAddButton(page, 'Box')
    await bottomControlsAtRest(page)
    const parts: [string, Locator][] = [
      ['scene pill', page.getByRole('group', { name: 'Scene', exact: true })],
      ['stage switch', page.getByRole('radiogroup', { name: 'Stage', exact: true })],
      ['view switch', page.getByRole('radiogroup', { name: 'View', exact: true })],
      ['options', page.getByRole('button', { name: 'Options', exact: true })],
      ['objects', page.getByRole('button', { name: 'Objects', exact: true })],
      ['drawer', drawer(page)],
      ['drawer handle', page.getByRole('button', { name: 'Tuck settings away', exact: true })],
      ['add', page.getByRole('button', { name: 'Add', exact: true })],
    ]
    const boxes = await Promise.all(parts.map(async ([name, l]) => [name, (await l.boundingBox())!] as const))
    const size = page.viewportSize()!
    for (const [name, b] of boxes) {
      expect(b.x >= -0.5 && b.y >= -0.5 && b.x + b.width <= size.width + 0.5 && b.y + b.height <= size.height + 0.5, `${name} on screen`).toBe(true)
    }
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [an, a] = boxes[i]!
        const [bn, b] = boxes[j]!
        const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5
        // The handle is the drawer's own tab on its edge.
        if (an === 'drawer' && bn === 'drawer handle') continue
        expect(overlap, `${an} and ${bn} overlap`).toBe(false)
      }
  })
}

for (const orientation of ['landscape', 'portrait'] as const) {
  test(`${orientation}: the "+" ring opens beside its button, in the Set and Light stages, inside the visible scene`, async ({ page }) => {
    const v = page.viewportSize()!
    if (orientation === 'portrait') await page.setViewportSize({ width: Math.min(v.width, v.height), height: Math.max(v.width, v.height) })
    await freshNewLayout(page)
    const add = page.getByRole('button', { name: 'Add', exact: true })
    const check = async (what: string) => {
      await activate(page, add)
      const menu = ring(page, 'Add')
      await expect(menu).toBeVisible()
      const b = (await add.boundingBox())!
      const size = page.viewportSize()!
      const top = (await page.getByRole('banner').boundingBox())!
      const r = (await menu.boundingBox())!
      expect(r.x >= -0.5 && r.x + r.width <= size.width + 0.5 && r.y + r.height <= size.height + 0.5, `${what}: ring on screen`).toBe(true)
      expect(r.y, `${what}: ring below the top bar`).toBeGreaterThanOrEqual(top.y + top.height - 0.5)
      // The ring as a whole (its disc) beside the button, not over it: 16 px clear.
      const disc = Math.hypot(r.x + r.width / 2 - (b.x + b.width / 2), r.y + r.height / 2 - (b.y + b.height / 2)) - r.width / 2 - b.width / 2
      expect(disc, `${what}: the ring clear of the button`).toBeGreaterThanOrEqual(16 - 0.5)
      for (const item of await ringItems(menu).all()) {
        const i = (await item.boundingBox())!
        const label = `${what}: ${await item.textContent()}`
        // Both are round: the gap between the item's circle and the button's. Never on the button (16 px clear), and near it: within
        // 360 px (the ring is 304 px across).
        const gap = Math.hypot(i.x + i.width / 2 - (b.x + b.width / 2), i.y + i.height / 2 - (b.y + b.height / 2)) - i.width / 2 - b.width / 2
        expect(gap, `${label} clear of the button`).toBeGreaterThanOrEqual(16 - 0.5)
        expect(gap, `${label} near the button`).toBeLessThanOrEqual(360)
      }
      await closeRing(page)
    }
    await check('Set')
    // The Camera stage's Add button adds a camera at once (rings-add-only design, rule 3): only Set and Light open a ring from it.
    await activate(page, stageRadio(page, 'Light'))
    await check('Light')
  })
}

test('deleting the only light falls back to Layout view (the scene stays visible); undoing the delete brings Lit back', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await activate(page, stageRadio(page, 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  const viewItem = async (name: string) => {
    await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
    const checked = await optionsMenu(page).getByRole('menuitemcheckbox', { name, exact: true }).getAttribute('aria-checked')
    await page.keyboard.press('Escape')
    await expect(optionsMenu(page)).toHaveCount(0)
    return checked
  }
  expect(await viewItem('Lit view')).toBe('true')
  await activate(page, drawer(page).getByRole('button', { name: 'Delete', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).map((n) => n.name)).toEqual(['Box 1'])
  expect(await viewItem('Layout view')).toBe('true')
  await press(page, 'Undo')
  await expect.poll(async () => (await sceneNodes(page)).length).toBe(2)
  expect(await viewItem('Lit view')).toBe('true')
})

test('Look through from a camera’s ring shows the camera view, in the Camera stage only; its close button returns to the editor view alone', async ({ page }) => {
  await freshNewLayout(page)
  await activate(page, stageRadio(page, 'Camera'))
  await addFromAddButton(page, 'Camera')
  const camera = await nodeIdNamed(page, 'Camera 1')
  await tapEmptyScene(page)
  await settled(page)
  await holdAt(page, await screenPointOf(page, camera))
  await activate(page, ring(page, 'Camera 1').getByRole('menuitemcheckbox', { name: 'Look through', exact: true }))
  const close = page.getByRole('button', { name: 'Close camera view', exact: true })
  await expect(close).toBeVisible()
  const views = () => page.evaluate(() => (window as unknown as { __lightStudioE2E: { viewRects(): { editor: unknown; camera: { x: number; y: number; width: number; height: number } | null } } }).__lightStudioE2E.viewRects())
  await expect.poll(async () => (await views()).camera !== null).toBe(true)
  // On the camera view's top right corner, and 44 px.
  const c = (await views()).camera!
  const canvas = await canvasBox(page)
  const b = (await close.boundingBox())!
  expect(b.width).toBeGreaterThanOrEqual(44 - 0.5)
  expect(b.height).toBeGreaterThanOrEqual(44 - 0.5)
  expect(b.x).toBeGreaterThanOrEqual(canvas.x + c.x)
  expect(b.x + b.width).toBeLessThanOrEqual(canvas.x + c.x + c.width + 0.5)
  expect(b.x + b.width).toBeGreaterThan(canvas.x + c.x + c.width - 80)
  // The camera view belongs to the Camera stage (ruling R6-1): Set and Light show their own layout (the editor alone), and coming back to
  // the Camera stage shows it again.
  for (const stage of ['Set', 'Light']) {
    await activate(page, stageRadio(page, stage))
    await expect(close).toHaveCount(0)
  }
  await activate(page, stageRadio(page, 'Camera'))
  await expect(close).toBeVisible()
  await activate(page, close)
  await expect(close).toHaveCount(0)
  await expect.poll(async () => (await views()).camera).toBeNull()
  await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
  await expect(optionsMenu(page).getByRole('menuitemcheckbox', { name: 'Editor view', exact: true })).toHaveAttribute('aria-checked', 'true')
})

test('Look through in Set, then Close camera view: the camera view stays closed after Light and back to Set (final review I1)', async ({ page }) => {
  await freshNewLayout(page)
  await activate(page, stageRadio(page, 'Camera'))
  await addFromAddButton(page, 'Camera')
  const camera = await nodeIdNamed(page, 'Camera 1')
  await activate(page, stageRadio(page, 'Set'))
  await tapEmptyScene(page)
  await settled(page)
  await holdAt(page, await screenPointOf(page, camera))
  await activate(page, ring(page, 'Camera 1').getByRole('menuitemcheckbox', { name: 'Look through', exact: true }))
  const close = page.getByRole('button', { name: 'Close camera view', exact: true })
  await expect(close).toBeVisible()
  await activate(page, close)
  await expect(close).toHaveCount(0)
  // Closing is Set's only way back to the editor, so it is Set's layout from now on: other stages and back do not reopen the camera view.
  await activate(page, stageRadio(page, 'Light'))
  await activate(page, stageRadio(page, 'Set'))
  await expect(stageRadio(page, 'Set')).toHaveAttribute('aria-checked', 'true')
  await expect(close).toHaveCount(0)
  const views = () => page.evaluate(() => (window as unknown as { __lightStudioE2E: { viewRects(): { camera: unknown } } }).__lightStudioE2E.viewRects())
  await expect.poll(async () => (await views()).camera).toBeNull()
})

test('at most four cameras: after four, the Camera item is disabled with its reason, and the drawer’s Duplicate too', async ({ page }) => {
  await freshNewLayout(page)
  await activate(page, stageRadio(page, 'Camera'))
  for (let i = 1; i <= 4; i++) {
    await addFromAddButton(page, 'Camera')
    await nodeNamed(page, `Camera ${i}`)
  }
  // The Add button adds none and says why (rings-add-only design, rule 3).
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await expect(page.getByText('At most 4 cameras', { exact: true }).first()).toBeVisible()
  expect((await sceneNodes(page)).filter((n) => n.kind === 'camera')).toHaveLength(4)
  await expect(ring(page, 'Add')).toHaveCount(0)
  // The fourth camera is selected: its Duplicate in the drawer is not offered either, and Ctrl+D adds nothing.
  await expect(drawer(page).getByRole('button', { name: 'Duplicate', exact: true })).toBeDisabled()
  await expect(drawer(page).getByText('At most 4 cameras', { exact: true })).toBeVisible()
  await page.keyboard.press('Control+d')
  expect((await sceneNodes(page)).filter((n) => n.kind === 'camera')).toHaveLength(4)
  // A hold on the floor opens the ring, its one item disabled with the reason (and deselects: so it comes last).
  await holdAt(page, await inEditor(page, 0.5, 0.7))
  const item = ring(page, 'Add').getByRole('menuitem', { name: 'Camera', exact: true })
  await expect(item).toBeDisabled()
  await expect(ring(page, 'Add').getByText('At most 4 cameras', { exact: true })).toBeVisible()
  await expect(item).toHaveAccessibleDescription('At most 4 cameras')
  await closeRing(page)
})
