import { type Locator, type Page } from '@playwright/test'
import { cameraEv100, cameraExposureScale, shutterSeconds } from '../src/core/optics/exposure.js'
import { releaseSelectedAim, clearStorage, test, expect, activate, ALL_TIERS, cameraScreenPointAtWorld, chooseLayout, closeEnvironment, closeObjects, deselect, displayFrames, fill, fingers, framesRenderedDuring, gizmoHandleAlong, isOn, nodeIdOf, pagePixels, sceneNodes, press, runAtTier, screenPointAtWorld, selectNode, setSnap, settled, tierTitle, viewRects } from './helpers.js'

// Tests of the camera view added in the review round of Task 4: pointer isolation with several fingers, the present pass's clipping and
// arithmetic, the camera view's brightness against the editor view, editor objects never in the camera view, and panning in split.

type Vec = { x: number; y: number; z: number }
type Point = { x: number; y: number }
type Hook = {
  presentPixel(texel: (number | string)[], exposure: number): [number, number, number] | null
  editorCamera(): { position: Vec; target: Vec }
}
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const editorCamera = (page: Page) => page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.editorCamera())
const present = (page: Page, texel: (number | string)[], exposure: number) =>
  page.evaluate(([t, e]) => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.presentPixel(t, e), [texel, exposure] as const)

async function fresh(page: Page) {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await clearStorage(page)
  await page.goto('/?e2e')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
}

async function place(page: Page, p: Partial<Vec>, r: Partial<Vec> = {}) {
  for (const [k, v] of Object.entries(p)) await fill(page, `Position ${k.toUpperCase()}`, String(v))
  if (Object.keys(r).length > 0) await releaseSelectedAim(page) // an aimed node's rotation is its target's (aim-lock design)
  for (const [k, v] of Object.entries(r)) await fill(page, `Rotation ${k.toUpperCase()}`, String(v))
}

async function addCamera(page: Page) {
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(field(page, 'Name')).toHaveValue(/^Camera/)
}

/** The display RGB at a page point: the per-channel median of the 5 by 5 pixels around it (a thin line through it does not count). */
async function displayAt(page: Page, p: Point): Promise<[number, number, number]> {
  const px = await pagePixels(page, { x: p.x - 2, y: p.y - 2, width: 5, height: 5 })
  const median = (k: number) => {
    const v: number[] = []
    for (let i = k; i < px.data.length; i += 4) v.push(px.data[i]!)
    v.sort((a, b) => a - b)
    return v[Math.floor(v.length / 2)]!
  }
  return [median(0), median(1), median(2)]
}

const isTouchProject = (name: string) => name !== 'desktop'

// ---- Pointer isolation with several fingers (touch projects) ----

/** A box at the origin and a camera, split layout, nothing selected; returns the views' rectangles. */
async function splitScene(page: Page) {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await addCamera(page)
  await deselect(page)
  return chooseLayout(page, 'Split view')
}

/**
 * Records the pointer events that reach a button (in the page, from now on). A tap made with a second finger while another is down gets its
 * pointerdown and pointerup, but Chromium sends no click for it (checked with the first finger on the hierarchy panel too, no canvas
 * involved): the tests can only check that nothing swallows its events, and that a tap after the gesture works.
 */
async function watchButton(page: Page, button: Locator): Promise<() => Promise<string[]>> {
  await button.evaluate((el) => {
    const w = window as unknown as { buttonEvents: string[] }
    w.buttonEvents = []
    for (const t of ['pointerdown', 'pointerup']) el.addEventListener(t, () => w.buttonEvents.push(t))
  })
  return () => page.evaluate(() => (window as unknown as { buttonEvents: string[] }).buttonEvents)
}

const azimuthOf = (c: { position: Vec; target: Vec }) => Math.atan2(c.position.x - c.target.x, c.position.z - c.target.z)

test('a finger resting in the camera view neither moves nor ends an orbit made by another finger in the editor view', async ({ page }, testInfo) => {
  test.skip(!isTouchProject(testInfo.project.name), 'several fingers: touch projects')
  const r = await splitScene(page)
  const editor = r.editor!
  const camera = r.camera!
  await settled(page)
  const start = await editorCamera(page)
  const height = (await page.locator('canvas').boundingBox())!.height
  const f = await fingers(page)
  // Finger 1 goes down in the editor view and stays still; finger 2 goes down in the camera view, wanders and lifts.
  const a = { x: editor.x + editor.width * 0.3, y: editor.y + editor.height * 0.6 }
  await f.down(1, a)
  const b = { x: camera.x + camera.width * 0.5, y: camera.y + camera.height * 0.5 }
  await f.down(2, b)
  for (let i = 1; i <= 8; i++) await f.move(2, { x: b.x + i * 15, y: b.y + i * 4 })
  await f.up(2)
  await displayFrames(page, 10)
  const still = await editorCamera(page)
  expect(still).toEqual(start) // finger 1 has not moved: nothing may have turned the view
  // Now finger 2 rests in the camera view while finger 1 orbits by a known distance, then finger 2 moves and lifts before finger 1 does.
  await f.down(2, b)
  const dx = 60
  for (let i = 1; i <= 6; i++) await f.move(1, { x: a.x + (dx * i) / 6, y: a.y })
  for (let i = 1; i <= 6; i++) await f.move(2, { x: b.x - i * 20, y: b.y })
  await f.up(2)
  await f.up(1)
  await f.done()
  await settled(page, 40_000) // the orbit's damping plays out
  const end = await editorCamera(page)
  // A one-finger drag of dx turns the view by 2 pi dx / element height (three-stdlib's OrbitControls), once damping has played out: the same
  // as the drag alone, whatever the finger in the camera view did.
  const turned = azimuthOf(end) - azimuthOf(start)
  const expected = (-2 * Math.PI * dx) / height
  expect(Math.abs(turned / expected - 1)).toBeLessThan(0.02)
  expect(end.position.y).toBeCloseTo(start.position.y, 3) // a horizontal drag: no change of height
})

test('a gizmo drag in the editor view ends where it would alone, as one undo step, while a second finger moves and lifts in the camera view', async ({ page }, testInfo) => {
  test.skip(!isTouchProject(testInfo.project.name), 'several fingers: touch projects')
  const r = await splitScene(page)
  await selectNode(page, 'Box 1')
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  const startX = await field(page, 'Position X').inputValue()
  const origin = { x: Number(startX), y: Number(await field(page, 'Position Y').inputValue()), z: Number(await field(page, 'Position Z').inputValue()) }
  const camera = r.camera!
  // Finger 1 runs along the page projection of the X axis, from a point on the X handle to 0.53 m further along: snapped to 0.1 m, the
  // box ends 0.5 m along (startX is a multiple of 0.1).
  const expected = String(Math.round((origin.x + 0.53) / 0.1) / 10)
  const drag = async (withThumb: boolean): Promise<string> => {
    await settled(page)
    const on = await gizmoHandleAlong(page, origin, { x: 1, y: 0, z: 0 }, 'X')
    const from = await screenPointAtWorld(page, on)
    const end = await screenPointAtWorld(page, { ...on, x: on.x + 0.53 })
    const at = (i: number) => ({ x: from.x + ((end.x - from.x) * i) / 8, y: from.y + ((end.y - from.y) * i) / 8 })
    const f = await fingers(page)
    await f.down(1, from)
    for (let i = 1; i <= 4; i++) await f.move(1, at(i))
    if (withThumb) {
      const b = { x: camera.x + camera.width * 0.2, y: camera.y + camera.height * 0.5 }
      await f.down(2, b)
      for (let i = 1; i <= 6; i++) await f.move(2, { x: b.x + i * 30, y: b.y - i * 5 })
      await f.up(2)
    }
    for (let i = 5; i <= 8; i++) await f.move(1, at(i))
    await f.up(1)
    await f.done()
    await expect.poll(() => field(page, 'Position X').inputValue()).not.toBe(startX)
    return field(page, 'Position X').inputValue()
  }
  // Alone, then with a thumb in the camera view: both where the finger put the box, the first drag after selecting included.
  expect(await drag(false)).toBe(expected)
  await press(page, 'Undo')
  await expect(field(page, 'Position X')).toHaveValue(startX)
  expect(await drag(true)).toBe(expected)
  // One undo step: a single undo puts the box back where it started.
  await press(page, 'Undo')
  await expect(field(page, 'Position X')).toHaveValue(startX)
  await press(page, 'Redo')
  await expect(field(page, 'Position X')).toHaveValue(expected)
})

test('a second finger tapping a top-bar button during a gizmo drag: the drag follows the first finger and ends only when it lifts, as one undo step; the button gets its events', async ({ page }, testInfo) => {
  test.skip(!isTouchProject(testInfo.project.name), 'several fingers: touch projects')
  // three-stdlib's controls follow every pointer's moves and releases on the document: the second finger's release on the button ended and
  // committed the drag half way (src/engine/gesturePointers.ts).
  await splitScene(page)
  await selectNode(page, 'Box 1')
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  // The top bar's Objects button (the stage screen's counterpart of the toolbar's Lit, which this tapped): closed.
  const objects = page.getByRole('button', { name: 'Objects', exact: true })
  await expect(objects).toHaveAttribute('aria-expanded', 'false')
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  const startX = await field(page, 'Position X').inputValue()
  const origin = { x: Number(startX), y: Number(await field(page, 'Position Y').inputValue()), z: Number(await field(page, 'Position Z').inputValue()) }
  // Snapped to 0.1 m, a drag 0.53 m along X ends 0.5 m along.
  const expected = String(Math.round((origin.x + 0.53) / 0.1) / 10)
  await settled(page)
  const on = await gizmoHandleAlong(page, origin, { x: 1, y: 0, z: 0 }, 'X')
  const from = await screenPointAtWorld(page, on)
  const end = await screenPointAtWorld(page, { ...on, x: on.x + 0.53 })
  const at = (i: number) => ({ x: from.x + ((end.x - from.x) * i) / 8, y: from.y + ((end.y - from.y) * i) / 8 })
  const box = (await objects.boundingBox())!
  const button = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const buttonEvents = await watchButton(page, objects)
  const f = await fingers(page)
  await f.down(1, from)
  for (let i = 1; i <= 3; i++) await f.move(1, at(i))
  // The other hand taps the button while the first finger is still dragging.
  await f.down(2, button)
  await f.move(1, at(4))
  await f.up(2)
  expect(await buttonEvents()).toEqual(['pointerdown', 'pointerup'])
  // Nothing was committed by that tap's release: the box is not moved in the document yet (the drawer shows the drag live: live-fields design).
  await displayFrames(page, 5)
  const boxId = await nodeIdOf(page, 'Box 1')
  expect((await sceneNodes(page)).find((n) => n.id === boxId)!.position.x).toBeCloseTo(origin.x, 2)
  for (let i = 5; i <= 8; i++) await f.move(1, at(i))
  await f.up(1)
  await f.done()
  await expect.poll(() => field(page, 'Position X').inputValue()).toBe(expected)
  // One undo step for the drag: a single Undo puts the box back where it started, a Redo where the finger put it.
  await press(page, 'Undo')
  await expect(field(page, 'Position X')).toHaveValue(startX)
  await press(page, 'Redo')
  await expect(field(page, 'Position X')).toHaveValue(expected)
  // A tap on the button once the drag is over works.
  await activate(page, objects)
  await expect(objects).toHaveAttribute('aria-expanded', 'true')
  await closeObjects(page)
})

test('a second finger tapping a top-bar button during a one-finger orbit: the view turns as the first finger alone turns it', async ({ page }, testInfo) => {
  test.skip(!isTouchProject(testInfo.project.name), 'several fingers: touch projects')
  const r = await splitScene(page)
  const editor = r.editor!
  await settled(page)
  const start = await editorCamera(page)
  const height = (await page.locator('canvas').boundingBox())!.height
  const objects = page.getByRole('button', { name: 'Objects', exact: true })
  const box = (await objects.boundingBox())!
  const button = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const buttonEvents = await watchButton(page, objects)
  const a = { x: editor.x + editor.width * 0.3, y: editor.y + editor.height * 0.6 }
  const dx = 60
  const f = await fingers(page)
  await f.down(1, a)
  for (let i = 1; i <= 3; i++) await f.move(1, { x: a.x + (dx * i) / 6, y: a.y })
  // The second finger presses the button, drifts across the page while pressed (a move far from the first finger), and lifts.
  await f.down(2, button)
  await f.move(2, { x: button.x + 4, y: button.y + 3 })
  await f.up(2)
  for (let i = 4; i <= 6; i++) await f.move(1, { x: a.x + (dx * i) / 6, y: a.y })
  await f.up(1)
  await f.done()
  expect(await buttonEvents()).toEqual(['pointerdown', 'pointerup'])
  await settled(page, 40_000) // the orbit's damping plays out
  const endCamera = await editorCamera(page)
  const turned = azimuthOf(endCamera) - azimuthOf(start)
  const expectedTurn = (-2 * Math.PI * dx) / height
  expect(Math.abs(turned / expectedTurn - 1)).toBeLessThan(0.02)
  expect(endCamera.position.y).toBeCloseTo(start.position.y, 3)
  await activate(page, objects)
  await expect(objects).toHaveAttribute('aria-expanded', 'true')
  await closeObjects(page)
})

test('a two-finger pinch wholly inside the camera view does nothing', async ({ page }, testInfo) => {
  test.skip(!isTouchProject(testInfo.project.name), 'several fingers: touch projects')
  const r = await splitScene(page)
  const camera = r.camera!
  await settled(page)
  const before = await editorCamera(page)
  const c = { x: camera.x + camera.width / 2, y: camera.y + camera.height / 2 }
  const f = await fingers(page)
  await f.down(1, { x: c.x - 20, y: c.y })
  await f.down(2, { x: c.x + 20, y: c.y })
  for (let i = 1; i <= 6; i++) {
    await f.move(1, { x: c.x - 20 - i * 15, y: c.y - i * 3 })
    await f.move(2, { x: c.x + 20 + i * 15, y: c.y + i * 3 })
  }
  await f.up(1)
  await f.up(2)
  await f.done()
  expect(await framesRenderedDuring(page, 30)).toBe(0)
  expect(await editorCamera(page)).toEqual(before)
})

// ---- The present pass, pixel by pixel ----

/** Display value (0..255) back to linear, through the sRGB transfer. */
const toLinear = (v: number) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

test('the present pass: clipped and non-finite pixels show white, exposure is applied once, edges are divided by their coverage, empty is black', async ({ page }, testInfo) => {
  await fresh(page)
  await settled(page)
  const probe = await present(page, [0, 0, 0, 0], 1)
  if (probe === null) {
    if (testInfo.project.name === 'desktop') throw new Error('the linear camera-view pipeline (half-float targets) is required on desktop')
    test.skip(true, 'no half-float render targets')
    return
  }
  const ev18 = cameraExposureScale(18)
  // At the half-float ceiling, or beyond it (stored as infinity), at a bright camera setting (EV100 18): display white, not grey.
  for (const texel of [[65504, 65504, 65504, 1], [65000, 10, 10, 1], ['Infinity', 'Infinity', 'Infinity', 1], ['Infinity', 'Infinity', 'Infinity', 0.5]]) {
    const out = (await present(page, texel, ev18))!
    expect(Math.min(...out), `texel ${texel.join(',')}`).toBeGreaterThanOrEqual(254)
  }
  // Just under the ceiling it is exposed and tone-mapped as any other value: at EV100 18, 60000 nits is dark grey.
  expect(Math.max(...(await present(page, [60000, 60000, 60000, 1], ev18))!)).toBeLessThan(200)
  // A half-covered edge pixel whose covered samples sat at the ceiling stores half of it (premultiplied): still clipped, white. Half of
  // 60000 at half coverage is 60000 nits, not clipped: grey.
  expect(Math.min(...(await present(page, [32752, 32752, 32752, 0.5], ev18))!)).toBeGreaterThanOrEqual(254)
  expect(Math.max(...(await present(page, [30000, 30000, 30000, 0.5], ev18))!)).toBeLessThan(200)
  // A NaN (an infinity under a transparent surface) is not printed black.
  expect(Math.min(...(await present(page, ['NaN', 'NaN', 'NaN', 1], ev18))!)).toBeGreaterThanOrEqual(254)
  expect(Math.min(...(await present(page, ['NaN', 0, 0, 1], ev18))!)).toBeGreaterThanOrEqual(254)
  // Nothing drawn (coverage 0): black.
  expect(await present(page, [0, 0, 0, 0], 1)).toEqual([0, 0, 0])
  // Exposure applied once: radiance 2 at exposure 1/4 shows as radiance 0.5 at exposure 1 (twice would show 0.125).
  const once = (await present(page, [2, 2, 2, 1], 0.25))!
  const reference = (await present(page, [0.5, 0.5, 0.5, 1], 1))!
  for (let k = 0; k < 3; k++) expect(Math.abs(once[k]! - reference[k]!)).toBeLessThanOrEqual(1)
  expect(Math.abs(once[0]! - (await present(page, [0.125, 0.125, 0.125, 1], 1))![0]!)).toBeGreaterThan(20)
  // A half-covered edge pixel of a bright surface over nothing: half the full pixel's linear display value (its radiance is divided by its
  // coverage before tone mapping, then blended over black). Skipping the division would tone-map half the radiance: about 15% less here.
  const full = (await present(page, [3, 3, 3, 1], 1))!
  const edge = (await present(page, [1.5, 1.5, 1.5, 0.5], 1))!
  expect(toLinear(edge[0]!) / toLinear(full[0]!)).toBeCloseTo(0.5, 1)
  expect(Math.abs(toLinear(edge[0]!) / toLinear(full[0]!) - 0.5)).toBeLessThan(0.02)
})

// ---- The camera view's brightness ----

/** log2(256 * 48): f/16 at 180 degrees and 24 fps. */
const F16_48 = Math.log2(256 * 48)

for (const tier of ALL_TIERS) test(`the camera view's brightness: the same as the editor view at the same EV, a stop of ISO doubles it, and settings beyond the viewer's range are not clamped${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier)
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Colour', '#ffffff')
  await press(page, 'Add')
  await press(page, 'Sun') // 100 000 lux from the south-east, 45 degrees up; the view becomes Lit
  await expect.poll(() => isOn(page, 'Lit')).toBe(true)
  await addCamera(page)
  await place(page, { x: 0, y: 1.6, z: 4 }, { x: -20, y: 0, z: 0 })
  // f/16, 1/48 s, ISO 100 and an ND that makes EV100 exactly 14 (inside the viewer's range).
  await fill(page, 'Aperture', '16')
  await fill(page, 'ISO', '100')
  const nd = 14 - F16_48
  await fill(page, 'ND value', String(nd))
  expect(cameraEv100(16, shutterSeconds(180, 24), 100, nd)).toBeCloseTo(14, 9)
  const setViewerEv = async (ev: number) => {
    await press(page, 'Environment')
    await fill(page, 'Viewer exposure value', String(ev))
    await closeEnvironment(page)
    await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
  }
  await setViewerEv(14)
  await deselect(page)
  await chooseLayout(page, 'Split view')
  // A sunlit point of the ground (an 18% card) in the middle of a grid cell, and the white box's sunlit top.
  const ground = { x: 0.5, y: 0, z: 1.5 }
  const top = { x: 0, y: 1, z: 0 }
  const both = async (w: Vec) => {
    await settled(page)
    return { editor: await displayAt(page, await screenPointAtWorld(page, w)), camera: await displayAt(page, (await cameraScreenPointAtWorld(page, w))!) }
  }
  const same = (a: number[], b: number[], tolerance = 2) => a.every((v, k) => Math.abs(v - b[k]!) <= tolerance)
  const at14 = await both(ground)
  console.log('ground at EV 14: editor', at14.editor, 'camera', at14.camera)
  expect(Math.max(...at14.camera)).toBeGreaterThan(20) // a visible grey, not black or white
  expect(Math.max(...at14.camera)).toBeLessThan(235)
  expect(same(at14.editor, at14.camera), `${at14.editor} vs ${at14.camera}`).toBe(true)
  // One stop more ISO: the camera view as bright as the editor view one stop down; the editor view itself unchanged.
  await selectNode(page, 'Camera 1')
  await fill(page, 'ISO', '200')
  await deselect(page)
  const iso200 = await both(ground)
  expect(same(iso200.editor, at14.editor, 1)).toBe(true)
  expect(Math.max(...iso200.camera)).toBeGreaterThan(Math.max(...at14.camera) + 5)
  await setViewerEv(13)
  const at13 = await both(ground)
  expect(same(at13.editor, iso200.camera), `${at13.editor} vs ${iso200.camera}`).toBe(true)
  // Beyond the viewer's range: f/22, 1 degree at 120 fps, ISO 100, ND 3 is EV100 27.3; the viewer stops at 24 (20.8 before Task 7). The white
  // box top is visibly darker in the camera view than in the editor view at EV 20.8 (at 24 the editor view is too dark to compare), so the
  // camera's exposure is not clamped to 20.8; that it is not clamped to 24 either is the unit test of cameraExposureScale.
  await selectNode(page, 'Camera 1')
  await fill(page, 'Aperture', '22')
  await fill(page, 'ISO', '100')
  await fill(page, 'Shutter angle', '1')
  await fill(page, 'Frame rate', '120')
  await fill(page, 'ND value', '3')
  expect(cameraEv100(22, shutterSeconds(1, 120), 100, 3)).toBeGreaterThan(27)
  await deselect(page)
  await setViewerEv(20.8)
  const limit = await both(top)
  console.log('box top: editor at EV 20.8', limit.editor, 'camera at EV100 27.3', limit.camera)
  expect(Math.max(...limit.editor)).toBeGreaterThan(10)
  expect(Math.max(...limit.camera)).toBeLessThan(Math.max(...limit.editor) - 8)
})

// ---- Editor objects never in the camera view ----

test('the camera view shows no light helper, gizmo or grid: there it shows the plain sunlit ground, where the editor view shows them', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Sun')
  await addCamera(page)
  await place(page, { x: 0, y: 1.6, z: 4 }, { x: -25, y: 0, z: 0 })
  await fill(page, 'Aperture', '16')
  await fill(page, 'ISO', '100')
  await fill(page, 'ND value', String(14 - F16_48))
  // A switched-off spot hovering over the sunlit ground in front of the camera: its helper, and the gizmo once selected; it lights nothing.
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await place(page, { x: 0.5, y: 0.5, z: 1.8 })
  await activate(page, field(page, 'On'))
  await expect(field(page, 'On')).not.toBeChecked()
  await chooseLayout(page, 'Split view')
  await settled(page)
  const spot = { x: 0.5, y: 0.5, z: 1.8 }
  const gridCrossing = { x: 1, y: 0, z: 1 }
  // The pixel and eight around it, 24 px away (more than the helper's radius on screen): on plain ground they agree; a helper, the gizmo
  // or a grid line would set the middle apart. And all of it is the sunlit ground's own value, which the editor view at the same EV shows
  // in the middle of a grid cell (the two views agree to 2/255 at the same EV: see the brightness test).
  const ring = async (p: Point) => {
    const px = await pagePixels(page, { x: p.x - 24, y: p.y - 24, width: 49, height: 49 })
    const at = (x: number, y: number) => [0, 1, 2].map((k) => px.data[(y * px.width + x) * 4 + k]!)
    return { centre: at(24, 24), around: ([[0, 0], [24, 0], [48, 0], [0, 24], [48, 24], [0, 48], [24, 48], [48, 48]] as const).map(([x, y]) => at(x, y)) }
  }
  const differs = (a: number[], b: number[]) => Math.max(...a.map((v, k) => Math.abs(v - b[k]!)))
  await press(page, 'Environment')
  await fill(page, 'Viewer exposure value', '14')
  await closeEnvironment(page)
  await settled(page)
  const ground = await displayAt(page, await screenPointAtWorld(page, { x: 0.5, y: 0, z: 1.5 }))
  expect(Math.max(...ground)).toBeGreaterThan(40)
  for (const w of [spot, gridCrossing]) {
    const inCamera = (await cameraScreenPointAtWorld(page, w))!
    const g = (await viewRects(page)).gate!
    expect(inCamera.x > g.x + 30 && inCamera.x < g.x + g.width - 30 && inCamera.y > g.y + 30 && inCamera.y < g.y + g.height - 30).toBe(true)
    const r = await ring(inCamera)
    expect(differs(r.centre, ground), `camera view at ${JSON.stringify(w)}: ${r.centre} against the ground ${ground}`).toBeLessThanOrEqual(3)
    for (const n of r.around) expect(differs(n, ground)).toBeLessThanOrEqual(3)
  }
  // The editor view does draw the helper and the gizmo there (so the comparison above can tell).
  const e = await screenPointAtWorld(page, spot)
  const near = await pagePixels(page, { x: e.x - 24, y: e.y - 24, width: 49, height: 49 })
  let most = 0
  for (let i = 0; i < near.data.length; i += 4) most = Math.max(most, differs([near.data[i]!, near.data[i + 1]!, near.data[i + 2]!], ground))
  expect(most).toBeGreaterThan(40)
})

// ---- Panning in split ----

test('in stacked split, panning moves the scene with the pointer, as in the editor layout', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'a right-button drag pans on desktop')
  // A canvas under 1024 px wide stacks the split (the canvas fills the window: the classic screen's canvas in a 1440 x 900 window).
  await page.setViewportSize({ width: 880, height: 804 })
  await fresh(page)
  await addCamera(page)
  await deselect(page)
  const pan = async () => {
    await settled(page)
    const e = (await viewRects(page)).editor!
    const before = await screenPointAtWorld(page, { x: 0, y: 0, z: 0 })
    const from = { x: e.x + e.width * 0.3, y: e.y + e.height * 0.8 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down({ button: 'right' })
    for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + 10 * i, from.y)
    await page.mouse.up({ button: 'right' })
    await settled(page)
    const after = await screenPointAtWorld(page, { x: 0, y: 0, z: 0 })
    return after.x - before.x
  }
  const single = await pan()
  const r = await chooseLayout(page, 'Split view')
  expect(r.arrangement).toBe('stacked')
  const split = await pan()
  console.log(`a 100 px pan moves the orbit target ${single.toFixed(1)} px in the editor layout and ${split.toFixed(1)} px in stacked split`)
  expect(Math.abs(single - 100)).toBeLessThan(4)
  expect(Math.abs(split - 100)).toBeLessThan(4)
})
