import { type Page } from '@playwright/test'
import { autoIso, cameraEv100, cameraExposureScale, shutterSeconds } from '../src/core/optics/exposure.js'
import { autoIsoNote, formatExposureOffset, viewerCopyNote } from '../src/core/optics/format.js'
import { FALSE_COLOUR_BANDS, MID_GREY_EXPOSED, stopsFromGrey, videoSignalPercent } from '../src/core/optics/falseColour.js'
import { test, expect, activate, chooseLayout, closeEnvironment, deselect, fill, frameCount, framesRenderedDuring, freshScene, inStage, isOn, nodeNames, openEnvironment, openSceneDocument, press, readStoredScene, savedToStorage, selectNode, settled, viewRects, type PageRect } from './helpers.js'
import { dofScene, type Lens, type SceneBuilder } from './dofScenes.js'

// Task 7: the camera's exposure controls, Auto (meters once, sets ISO) and Copy to viewer, and the viewer exposure's independence. Values are
// read from the stored scene, the linear and signal hooks (src/engine/E2EHook.tsx), and predicted with src/core/optics.

type Point = { x: number; y: number }
type Rgb = [number, number, number]
type Stats = { frames: number; cameraRenders: number; cameraMeterRenders: number; cameraRendersLastFrame: number; dofPassesLastFrame: number; dofRan: boolean; sceneRendersLastFrame: number }
type Hook = {
  canvasPixels(r: PageRect): { data: number[] } | null
  canvasDigest(r: PageRect): { hash: number; bytes: number } | null
  cameraSignalAt(p: Point): { signal: number; clipped: boolean } | null
  cameraImageLuminance(r: PageRect): { values: number[] } | null
  cameraFrameAverage(): number | null
  cameraImageAverage(): { average: number; coverage: number } | null
  cameraLuminanceAt(p: Point): number | null
  meterAverage(view: 'editor' | 'camera'): number | null
  meterLights(): boolean
  cameraPipeline(): string
  screenPointAt(w: { x: number; y: number; z: number }): Point
  cameraScreenPointAtWorld(w: { x: number; y: number; z: number }): Point | null
  viewStats(): Stats
}
const hook = <K extends keyof Hook>(page: Page, method: K, ...args: Parameters<Hook[K]>): Promise<ReturnType<Hook[K]>> =>
  page.evaluate(
    ([m, a]) => {
      const h = (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E
      return h[m]!(...a)
    },
    [method, args] as [string, unknown[]],
  ) as Promise<ReturnType<Hook[K]>>

type StoredCamera = { iso: number; fNumber: number; shutterAngle: number; frameRate: number; ndStops: number; [k: string]: unknown }
const stored = async (page: Page) => JSON.parse(await readStoredScene(page)) as { nodes: Record<string, StoredCamera>; environment: { exposureEv: number } }
const storedCamera = async (page: Page) => (await stored(page)).nodes.camera!
const ev100Of = (c: StoredCamera) => cameraEv100(c.fNumber, shutterSeconds(c.shutterAngle, c.frameRate), c.iso, c.ndStops)
const note = (page: Page) => page.getByRole('status', { name: 'Camera exposure note' })
const readOut = (page: Page) => page.getByLabel('Exposure', { exact: true })
const near = (a: readonly number[], b: readonly number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance)
const bytes = (rgb: readonly number[]): Rgb => rgb.map((v) => Math.round(v * 255)) as Rgb

/** The exposed linear value of a neutral pixel whose false-colour signal is `percent` (the inverse of the BT.709 OETF; unit-tested in core). */
const exposedOf = (percent: number): number => MID_GREY_EXPOSED * 2 ** stopsFromGrey(percent)

/** The sun up and to the left: perpendicular-ish to nothing in particular, so the camera body straight over the frame casts no shadow into it. */
const ANGLED = { x: -4, y: 6, z: -2 }
/** The ground's illuminance under the ANGLED sun of 100 000 lux, and the 18% ground's luminance: E rho / pi. */
const GROUND_NITS = (100_000 * (6 / Math.hypot(4, 6, 2)) * 0.18) / Math.PI

/** A camera 2 m over the sunlit 18% ground looking straight down: the ground fills the frame. */
function groundOnly(lens: Partial<Lens> = {}, height = 2): SceneBuilder {
  const s = dofScene({ x: 0, y: height, z: 0.001 }, { x: 0, y: 0, z: 0 }, { focalLength: 50, fNumber: 4, focusDistance: height, ...lens }, ANGLED)
  // A neutral sun: the signal's luma then inverts to the exposed value exactly.
  ;(s.doc.nodes.sun as { colorKelvin: number }).colorKelvin = 6500
  return s
}

/** Opens a scene document in a layout, settled; false (skip) without the linear pipeline on a tablet (required on desktop). */
async function open(page: Page, s: SceneBuilder, layout: 'Camera view' | 'Split view' | null = 'Camera view'): Promise<boolean> {
  await openSceneDocument(page, s.doc)
  if (layout) await chooseLayout(page, layout, 20_000)
  await settled(page)
  if ((await hook(page, 'cameraPipeline')) === 'linear') return true
  if (test.info().project.name === 'desktop') throw new Error('the linear camera-view pipeline (half-float targets) is required on desktop')
  return false
}

async function selectCamera(page: Page) {
  await selectNode(page, 'Camera 1')
  await expect(page.getByRole('button', { name: 'Auto ISO', exact: true })).toBeVisible()
}

/** Presses Auto and waits until it has finished (the button is enabled again and the note says no "Metering…"), then for frames to stop. */
async function auto(page: Page) {
  await press(page, 'Auto ISO')
  await expect(page.getByRole('button', { name: 'Auto ISO', exact: true })).toBeEnabled({ timeout: 30_000 })
  await expect(note(page)).not.toHaveText('Metering…')
  await settled(page)
}

const gateCentre = async (page: Page): Promise<Point> => {
  const g = (await viewRects(page)).gate!
  return { x: g.x + g.width / 2, y: g.y + g.height / 2 }
}

/** The display RGB at a page point in a frame drawn now: the per-channel median of the 5 by 5 device pixels around it. */
async function canvasAt(page: Page, p: Point): Promise<Rgb> {
  const px = (await hook(page, 'canvasPixels', { x: p.x - 2.5, y: p.y - 2.5, width: 5, height: 5 }))!
  const median = (k: number) => {
    const v: number[] = []
    for (let i = k; i < px.data.length; i += 4) v.push(px.data[i]!)
    v.sort((a, b) => a - b)
    return v[Math.floor(v.length / 2)]!
  }
  return [median(0), median(1), median(2)]
}

// ---- One stop on each control ----

/** Settings with the ND that puts the 18% ground at EV100 `ev` (near mid grey), the changed control, and the stop it is. */
const STOPS: { name: string; before: Partial<Lens>; field: string; after: string; ratio: number }[] = [
  // Exactly one stop: f/2.8284 (2 sqrt 2) to f/4. The marked f/2.8 is 2.8, which is 1.03 stops from f/4 (ratio 0.49): not what is asserted.
  { name: 'aperture f/2.8284 to f/4', before: { fNumber: 2 * Math.SQRT2 }, field: 'Aperture', after: '4', ratio: (2 * Math.SQRT2) ** 2 / 16 },
  { name: 'shutter 180 to 90 degrees', before: { fNumber: 4, shutterAngle: 180 }, field: 'Shutter angle', after: '90', ratio: 0.5 },
  { name: 'ISO 800 to 400', before: { fNumber: 4, iso: 800 }, field: 'ISO', after: '400', ratio: 0.5 },
  { name: 'ND 0 to 1', before: { fNumber: 16, shutterAngle: 45, iso: 100, ndStops: 0 }, field: 'ND value', after: '1', ratio: 0.5 },
]

for (const stop of STOPS) {
  test(`one stop of ${stop.name} halves a mid-grey surface's exposed linear value (within 2%)`, async ({ page }) => {
    const s = groundOnly(stop.before)
    const cam = s.doc.nodes.camera as StoredCamera
    // The ND that exposes the ground near 18% (ND 0 stays 0: its own settings land it within a tenth of a stop).
    if (stop.before.ndStops === undefined) cam.ndStops = Math.log2(GROUND_NITS / (0.18 * 0.694)) - ev100Of({ ...cam, ndStops: 0 })
    expect(cam.ndStops).toBeGreaterThanOrEqual(0)
    if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
    const p = await gateCentre(page)
    const before = (await hook(page, 'cameraSignalAt', p))!
    await selectCamera(page)
    await fill(page, stop.field, stop.after)
    await deselect(page)
    await settled(page)
    const after = (await hook(page, 'cameraSignalAt', p))!
    const ratio = exposedOf(after.signal) / exposedOf(before.signal)
    test.info().annotations.push({ type: stop.name, description: `signal ${before.signal.toFixed(2)}% -> ${after.signal.toFixed(2)}%, exposed ${exposedOf(before.signal).toFixed(4)} -> ${exposedOf(after.signal).toFixed(4)}, ratio ${ratio.toFixed(4)}` })
    expect(before.clipped || after.clipped).toBe(false)
    expect(exposedOf(before.signal)).toBeGreaterThan(0.12) // near mid grey to start with
    expect(Math.abs(ratio / stop.ratio - 1)).toBeLessThan(0.02)
    expect(Math.abs(ratio / 0.5 - 1)).toBeLessThan(0.02)
  })
}

// ---- Auto ----

/** How far from 18% grey Auto may leave a frame: half a third of a stop, as it picks a real ISO (live-fields design, rule 3). */
const REAL_ISO_STEP = 1 / 6

test('Auto brings the camera view to 18% within 1/6 stop (a real ISO value) plus 0.1 stop, changes only ISO in one undo step, and an 18% surface filling the frame then reads green at 40.9%', async ({ page }) => {
  // ND 7 at f/4: the ground needs about ISO 250 (in range); ISO 800 starts it 1.7 stops over.
  const s = groundOnly({ fNumber: 4, iso: 800, shutterAngle: 180, ndStops: 7 })
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const before = await storedCamera(page)
  await selectCamera(page)
  await expect(readOut(page)).toHaveText('–')
  await auto(page)
  await expect.poll(async () => (await storedCamera(page)).iso).not.toBe(800)
  const after = await storedCamera(page)
  expect({ ...after, iso: before.iso }).toEqual(before)
  // The average the meter sees, exposed by the new settings, is 0.18 within 1/6 stop (Auto picks a real third-stop ISO: live-fields design,
  // rule 3) and 0.1 stop of measurement.
  const average = (await hook(page, 'meterAverage', 'camera'))!
  const exposed = average * cameraExposureScale(ev100Of(after))
  test.info().annotations.push({ type: 'Auto', description: `average ${average.toFixed(1)} nits (ground ${GROUND_NITS.toFixed(1)}), ISO ${after.iso.toFixed(2)}, exposed ${exposed.toFixed(4)}` })
  expect(Math.abs(Math.log2(exposed / 0.18))).toBeLessThan(REAL_ISO_STEP + 0.1)
  expect(after.iso).toBeCloseTo(autoIso(average, after.fNumber, shutterSeconds(after.shutterAngle, after.frameRate), after.ndStops)!.iso, 6)
  // Shown whole; the read-out says where the reading sits; no note.
  await expect(page.getByLabel('ISO', { exact: true })).toHaveValue(String(Math.round(after.iso)))
  // Within the sixth of a stop a real ISO leaves.
  await expect(readOut(page)).toHaveText(/^(\+0\.0 stops|0\.[12] stops (over|under))$/)
  await expect(note(page)).toHaveText('')
  // The surface's signal is 18% grey's as the real ISO leaves it (within 1/6 stop of 40.9%): the signal of the exposure measured above,
  // within 0.7, and green on screen with false colour.
  const p = await gateCentre(page)
  const sig = (await hook(page, 'cameraSignalAt', p))!
  test.info().annotations.push({ type: 'signal after Auto', description: `${sig.signal.toFixed(2)}%` })
  const shown = MID_GREY_EXPOSED * (exposed / 0.18)
  expect(Math.abs(sig.signal - videoSignalPercent(shown, shown, shown))).toBeLessThanOrEqual(0.7)
  expect(Math.abs(sig.signal - 40.9)).toBeLessThanOrEqual(2.5)
  await deselect(page)
  await press(page, 'False colour')
  await settled(page)
  const green = FALSE_COLOUR_BANDS.find((b) => b.name === 'green')!
  expect(near(await canvasAt(page, await gateCentre(page)), bytes(green.rgb), 1)).toBe(true)
  // One undo step puts the ISO back.
  await press(page, 'Undo')
  await expect.poll(async () => (await storedCamera(page)).iso).toBe(800)
})

test('Auto on a frame half bright and half dark lands the average on 18%, neither half', async ({ page }) => {
  const s = groundOnly({ fNumber: 4, iso: 800, ndStops: 7 })
  s.prop('box', { x: -1.5, y: 0.01, z: 0 }, { x: 3, y: 0.02, z: 3 }, '#ffffff')
  s.prop('box', { x: 1.5, y: 0.01, z: 0 }, { x: 3, y: 0.02, z: 3 }, '#202020')
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  await selectCamera(page)
  await auto(page)
  await expect.poll(async () => (await storedCamera(page)).iso).not.toBe(800)
  await deselect(page)
  await settled(page)
  const scale = cameraExposureScale(ev100Of(await storedCamera(page)))
  const g = (await viewRects(page)).gate!
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  const half = async (left: boolean) => mean((await hook(page, 'cameraImageLuminance', { x: g.x + (left ? 0.1 : 0.6) * g.width, y: g.y + 0.2 * g.height, width: 0.3 * g.width, height: 0.6 * g.height }))!.values)
  const bright = (await half(true)) * scale
  const dark = (await half(false)) * scale
  const metered = (await hook(page, 'meterAverage', 'camera'))!
  const average = metered * scale
  // Independently: the camera looks straight down over x = 0, where the two boxes meet, so each fills exactly half the frame; their
  // luminances, read at single points in the middle of each half, give the expected mean (L bright + L dark) / 2.
  const lBright = (await hook(page, 'cameraLuminanceAt', { x: g.x + 0.25 * g.width, y: g.y + 0.5 * g.height }))!
  const lDark = (await hook(page, 'cameraLuminanceAt', { x: g.x + 0.75 * g.width, y: g.y + 0.5 * g.height }))!
  const expected = (lBright + lDark) / 2
  test.info().annotations.push({ type: 'halves', description: `bright ${bright.toFixed(3)}, dark ${dark.toFixed(4)}, average ${average.toFixed(4)}; metered ${metered.toFixed(1)} nits, halves ${lBright.toFixed(1)} and ${lDark.toFixed(1)}, expected mean ${expected.toFixed(1)}` })
  expect(Math.abs(metered / expected - 1)).toBeLessThan(0.01)
  expect(Math.abs(Math.log2(average / 0.18))).toBeLessThan(REAL_ISO_STEP + 0.1)
  expect(bright).toBeGreaterThan(0.18 * 1.5)
  expect(dark).toBeLessThan(0.18 / 1.5)
})

test('Auto clamps at ISO 50 in sunlight at f/1.4 and 180 degrees, says how far over and which ND would do it, and the note clears on the next exposure change', async ({ page }) => {
  const s = groundOnly({ fNumber: 1.4, shutterAngle: 180, iso: 800, ndStops: 0 })
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  await selectCamera(page)
  await auto(page)
  await expect.poll(async () => (await storedCamera(page)).iso).toBe(50)
  const average = (await hook(page, 'meterAverage', 'camera'))!
  const r = autoIso(average, 1.4, shutterSeconds(180, 24), 0)!
  expect(r.clampedStops).toBeLessThan(-7)
  const text = autoIsoNote(r.clampedStops, 50, 0)!
  test.info().annotations.push({ type: 'clamped', description: `${average.toFixed(0)} nits: ${text}` })
  await expect(note(page)).toHaveText(text)
  expect(text).toMatch(/^Still 7\.\d stops over at ISO 50\. Close the aperture or add ND \(ND 7\.\d would do it\)\.$/)
  await expect(readOut(page)).toHaveText(formatExposureOffset(-r.clampedStops))
  // The ND it names lands the frame on 18% at ISO 50.
  const nd = Number(/ND (\d+\.\d)/.exec(text)![1])
  expect(Math.abs(Math.log2((average * cameraExposureScale(cameraEv100(1.4, shutterSeconds(180, 24), 50, nd))) / 0.18))).toBeLessThan(0.06)
  await fill(page, 'ND value', String(nd))
  await expect(note(page)).toHaveText('')
  await expect(readOut(page)).toHaveText('–')
})

test('with nothing lit in view, Auto changes nothing and says why', async ({ page }) => {
  const s = groundOnly({ iso: 800 })
  ;(s.doc.nodes.sun as { enabled: boolean }).enabled = false
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  await selectCamera(page)
  await auto(page)
  await expect(note(page)).toHaveText('Nothing to meter: the camera sees no lit surface.')
  expect((await storedCamera(page)).iso).toBe(800)
})

test('Auto in the editor layout in Layout view meters with the lights, gives the split view reading, leaves the layout alone and then renders nothing', async ({ page }) => {
  const s = groundOnly({ fNumber: 4, iso: 800, ndStops: 7 })
  s.prop('box', { x: -0.3, y: 0.25, z: 0.2 }, { x: 0.5, y: 0.5, z: 0.5 }, '#ffffff')
  if (!(await open(page, s, null))) return test.skip(true, 'no linear pipeline')
  await press(page, 'Layout')
  await expect.poll(() => isOn(page, 'Layout')).toBe(true)
  await settled(page)
  expect((await viewRects(page)).camera).toBeNull()
  // No reading of an unlit scene is offered: the lights are not in the scene.
  expect(await hook(page, 'meterAverage', 'camera')).toBeNull()
  await selectCamera(page)
  // Timed from the press to the button being enabled again: the lights are mounted and taken out (shadow programs compiled and back).
  const t0 = Date.now()
  await press(page, 'Auto ISO')
  await expect(note(page)).toHaveText('Metering…')
  await expect(page.getByRole('button', { name: 'Auto ISO', exact: true })).toBeEnabled({ timeout: 30_000 })
  const layoutMs = Date.now() - t0
  await settled(page)
  await expect.poll(async () => (await storedCamera(page)).iso).not.toBe(800)
  const inLayout = (await storedCamera(page)).iso
  expect(await hook(page, 'meterLights')).toBe(false)
  expect((await viewRects(page)).camera).toBeNull()
  await expect.poll(() => isOn(page, 'Layout')).toBe(true)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  // The same scene metered with the camera view shown (lights there all along) gives the same ISO.
  await fill(page, 'ISO', '800')
  await chooseLayout(page, 'Split view', 20_000)
  await settled(page)
  const t1 = Date.now()
  await press(page, 'Auto ISO')
  await expect(page.getByRole('button', { name: 'Auto ISO', exact: true })).toBeEnabled({ timeout: 30_000 })
  const splitMs = Date.now() - t1
  await settled(page)
  await expect.poll(async () => (await storedCamera(page)).iso).not.toBe(800)
  const inSplit = (await storedCamera(page)).iso
  test.info().annotations.push({ type: 'ISO', description: `editor layout, Layout view ${inLayout.toFixed(2)} (${layoutMs} ms press to done); split ${inSplit.toFixed(2)} (${splitMs} ms)` })
  expect(Math.abs(Math.log2(inLayout / inSplit))).toBeLessThan(0.01)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
})

test('the meter reads before depth of field: the whole-gate average with heavy blur is the pre-blur average within 0.5%', async ({ page }) => {
  // f/1.4 focused on the ground 1.2 m below; boxes rising toward the lens are far out of focus. The ground fills the frame.
  const s = groundOnly({ fNumber: 1.4, focusDistance: 1.2, focalLength: 35 }, 1.2)
  s.prop('box', { x: -0.25, y: 0.35, z: 0.1 }, { x: 0.2, y: 0.7, z: 0.2 }, '#ffffff')
  s.prop('box', { x: 0.3, y: 0.25, z: -0.15 }, { x: 0.25, y: 0.5, z: 0.25 }, '#ffffff')
  s.prop('box', { x: 0.05, y: 0.15, z: 0.3 }, { x: 0.3, y: 0.3, z: 0.3 }, '#151515')
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const stats = await hook(page, 'viewStats')
  expect(stats.dofRan).toBe(true)
  const pre = (await hook(page, 'cameraFrameAverage'))!
  const post = (await hook(page, 'cameraImageAverage'))!
  const meter = (await hook(page, 'meterAverage', 'camera'))!
  test.info().annotations.push({ type: 'averages', description: `pre-blur ${pre.toFixed(2)}, post-blur ${post.average.toFixed(2)} (coverage ${post.coverage.toFixed(4)}), 256-px meter ${meter.toFixed(2)}` })
  expect(post.coverage).toBeGreaterThan(0.999)
  expect(Math.abs(post.average / pre - 1)).toBeLessThan(0.005)
  expect(Math.abs(meter / pre - 1)).toBeLessThan(0.01)
})

test('with partial coverage (a blurred object against empty space) the coverage-weighted average before and after depth of field agree within 0.5%', async ({ page }) => {
  // A camera 0.4 m up looking level: the ground below the horizon, empty space above it. A white box 0.6 m from the lens, far before the
  // 6 m focus at f/1.4, so its edges blur out into the uncovered sky; a grey box in focus further away.
  const s = dofScene({ x: 0, y: 0.4, z: 2 }, { x: 0, y: 0.4, z: -10 }, { focalLength: 35, fNumber: 1.4, focusDistance: 6, ndStops: 7 }, ANGLED)
  s.prop('box', { x: 0.12, y: 0.5, z: 1.4 }, { x: 0.12, y: 0.12, z: 0.12 }, '#ffffff')
  s.prop('box', { x: -0.6, y: 0.4, z: -4 }, { x: 0.8, y: 0.8, z: 0.8 }, '#808080')
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const stats = await hook(page, 'viewStats')
  expect(stats.dofRan).toBe(true)
  const pre = (await hook(page, 'cameraFrameAverage'))!
  const post = (await hook(page, 'cameraImageAverage'))!
  const meter = (await hook(page, 'meterAverage', 'camera'))!
  const difference = post.average / pre - 1
  test.info().annotations.push({ type: 'partial coverage', description: `pre-blur ${pre.toFixed(2)}, post-blur ${post.average.toFixed(2)} (coverage ${post.coverage.toFixed(4)}): ${(100 * difference).toFixed(3)}%; 256-px meter ${meter.toFixed(2)}` })
  expect(post.coverage).toBeGreaterThan(0.3)
  expect(post.coverage).toBeLessThan(0.8)
  expect(Math.abs(difference)).toBeLessThan(0.005)
})

test('Auto in split view with a Lit view: one metering render, and no more frames or camera renders than the ISO change itself needs', async ({ page }) => {
  if (!(await open(page, sunlit(), 'Split view'))) return test.skip(true, 'no linear pipeline')
  await press(page, 'Lit')
  await settled(page)
  await selectCamera(page)
  await settled(page)
  // What a typed ISO change costs.
  const e0 = await hook(page, 'viewStats')
  const ef0 = await frameCount(page)
  await fill(page, 'ISO', '200')
  await settled(page)
  const e1 = await hook(page, 'viewStats')
  const edit = { frames: (await frameCount(page)) - ef0, cameraRenders: e1.cameraRenders - e0.cameraRenders }
  // What Auto costs: its editor-only wait frame (the camera view keeps its image), its metering render, and the ISO change.
  const a0 = await hook(page, 'viewStats')
  const af0 = await frameCount(page)
  await auto(page)
  await expect.poll(async () => (await storedCamera(page)).iso).not.toBe(200)
  const a1 = await hook(page, 'viewStats')
  const autoCost = { frames: (await frameCount(page)) - af0, cameraRenders: a1.cameraRenders - a0.cameraRenders, meterRenders: a1.cameraMeterRenders - a0.cameraMeterRenders }
  test.info().annotations.push({ type: 'cost', description: `ISO typed: ${JSON.stringify(edit)}; Auto: ${JSON.stringify(autoCost)}` })
  expect(autoCost.meterRenders).toBe(1)
  expect(autoCost.cameraRenders).toBeLessThanOrEqual(edit.cameraRenders)
  expect(autoCost.frames).toBeLessThanOrEqual(edit.frames + 1)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
})

// ---- Copy to viewer, and independence ----

/** A sun overhead, a white box and a grey sphere on the 18% ground; the camera at 1.6 m, 4.5 m back. The views share a ground point. */
function sunlit(): SceneBuilder {
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 35, fNumber: 2, focusDistance: 4.5, iso: 100, ndStops: 7.4 }, { x: 0, y: 10, z: 0.001 })
  s.prop('box', { x: -0.6, y: 0.4, z: 0 }, { x: 0.8, y: 0.8, z: 0.8 }, '#ffffff')
  // Nearer the camera than the box (blurred), and off the lines of sight of both views to the ground point the tests compare.
  s.prop('sphere', { x: -1.2, y: 0.4, z: 2.5 }, { x: 0.8, y: 0.8, z: 0.8 }, '#808080')
  return s
}

test('Copy to viewer sets the viewer exposure to the camera EV100 in one undo step, and the two views then show a mid-grey ground alike', async ({ page }) => {
  if (!(await open(page, sunlit(), 'Split view'))) return test.skip(true, 'no linear pipeline')
  await press(page, 'Lit')
  await settled(page)
  const ground = { x: 0.3, y: 0, z: 1.5 }
  const both = async () => {
    await settled(page)
    return { editor: await canvasAt(page, await hook(page, 'screenPointAt', ground)), camera: await canvasAt(page, (await hook(page, 'cameraScreenPointAtWorld', ground))!) }
  }
  const before = await both()
  expect(near(before.editor, before.camera, 2)).toBe(false)
  await selectCamera(page)
  await press(page, 'Copy to viewer')
  const camera = await storedCamera(page)
  await expect.poll(async () => (await stored(page)).environment.exposureEv).toBe(ev100Of(camera))
  await deselect(page)
  const after = await both()
  test.info().annotations.push({ type: 'ground', description: `EV ${ev100Of(camera).toFixed(2)}: before editor ${before.editor} camera ${before.camera}; after editor ${after.editor} camera ${after.camera}` })
  expect(Math.max(...after.camera)).toBeGreaterThan(30)
  expect(Math.max(...after.camera)).toBeLessThan(230)
  expect(near(after.editor, after.camera, 2), `${after.editor} vs ${after.camera}`).toBe(true)
  // Beyond the viewer's range: clamped to 24, and said.
  await selectCamera(page)
  for (const [label, value] of [['Aperture', '22'], ['Shutter angle', '1'], ['Frame rate', '120'], ['ISO', '50'], ['ND value', '10']] as const) await fill(page, label, value)
  const bright = await storedCameraWhen(page, (c) => c.ndStops === 10)
  await press(page, 'Copy to viewer')
  await expect.poll(async () => (await stored(page)).environment.exposureEv).toBe(24)
  await expect(note(page)).toHaveText(viewerCopyNote(ev100Of(bright), 24))
  // One undo step each.
  await press(page, 'Undo')
  await expect.poll(async () => (await stored(page)).environment.exposureEv).toBe(ev100Of(camera))
})

async function storedCameraWhen(page: Page, ok: (c: StoredCamera) => boolean): Promise<StoredCamera> {
  await expect.poll(async () => ok(await storedCamera(page))).toBe(true)
  return storedCamera(page)
}

test("the viewer and camera exposures are independent: each changes only its own view's pixels, and a viewer change draws no camera scene and no depth of field", async ({ page }) => {
  if (!(await open(page, sunlit(), 'Split view'))) return test.skip(true, 'no linear pipeline')
  await press(page, 'Lit')
  await settled(page)
  expect((await hook(page, 'viewStats')).dofRan).toBe(true)
  // The viewer's exposure is in the Light stage's environment drawer: Look through (in the camera's drawer) gives the Light stage the split
  // layout too, so the camera view stays in place while the viewer's exposure changes. Then nothing is selected (the environment's drawer
  // shows with nothing selected) and the drawer stays open throughout, so neither the views nor a gizmo change between the readings.
  await selectCamera(page)
  await inStage(page, 'light')
  await press(page, 'Look through')
  await expect.poll(() => isOn(page, 'Split view')).toBe(true)
  await openEnvironment(page)
  await settled(page)
  const { editor, gate } = await viewRects(page)
  const digests = async () => ({ editor: (await hook(page, 'canvasDigest', editor!))!, camera: (await hook(page, 'canvasDigest', gate!))! })
  const start = await digests()
  // The viewer's exposure: frames are drawn, but the camera view presents its kept image (no scene render, no depth-of-field pass).
  await settled(page)
  const s0 = await hook(page, 'viewStats')
  const f0 = await frameCount(page)
  await fill(page, 'Viewer exposure value', '12')
  await expect.poll(async () => (await stored(page)).environment.exposureEv).toBe(12)
  await settled(page)
  const s1 = await hook(page, 'viewStats')
  test.info().annotations.push({ type: 'viewer change', description: `${(await frameCount(page)) - f0} frames, ${s1.cameraRenders - s0.cameraRenders} camera renders, dof passes in the last ${s1.dofPassesLastFrame}` })
  expect(await frameCount(page)).toBeGreaterThan(f0)
  expect(s1.cameraRenders).toBe(s0.cameraRenders)
  expect(s1.dofPassesLastFrame).toBe(0)
  const viewer = await digests()
  expect(viewer.camera).toEqual(start.camera)
  expect(viewer.editor).not.toEqual(start.editor)
  // The camera's exposure (the camera selected again, in its drawer): the editor view's pixels stay.
  await selectCamera(page)
  await settled(page)
  const selected = await digests()
  await fill(page, 'ISO', '200')
  await settled(page)
  const camera = await digests()
  expect(camera.editor).toEqual(selected.editor)
  expect(camera.camera).not.toEqual(selected.camera)
})

// ---- Reference scenes (numbers for the report) ----

const REFERENCE = ['sunlit exterior (Sun preset)', 'interior (Large soft box)', 'HDRI (Sunny sky)'] as const

for (const scene of REFERENCE) {
  test(`reference scene, ${scene}: Auto lands the default camera on 18%, or clamps and says so`, async ({ page }) => {
    await freshScene(page)
    await press(page, 'Add')
    await press(page, 'Box')
    if (scene.startsWith('sunlit')) {
      await press(page, 'Add')
      await press(page, 'Sun')
    } else if (scene.startsWith('interior')) {
      await press(page, 'Add')
      await press(page, 'Large soft box') // where the Add menu puts it: 2 m above the origin
    } else {
      await press(page, 'Environment')
      await activate(page, page.getByRole('radio', { name: 'Sunny sky', exact: true }))
      await closeEnvironment(page)
      await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
    }
    await press(page, 'Add')
    await press(page, 'Camera')
    await expect.poll(() => nodeNames(page)).toContain('Camera 1')
    await settled(page)
    await savedToStorage(page)
    const camera = Object.values((await stored(page)).nodes).find((n) => n.kind === 'camera')!
    await auto(page)
    await expect(note(page)).not.toHaveText('Metering…')
    await savedToStorage(page)
    const after = Object.values((await stored(page)).nodes).find((n) => n.kind === 'camera')!
    await chooseLayout(page, 'Split view', 20_000)
    await settled(page)
    const average = (await hook(page, 'meterAverage', 'camera'))!
    const r = autoIso(average, camera.fNumber, shutterSeconds(camera.shutterAngle, camera.frameRate), camera.ndStops)!
    const text = await note(page).textContent()
    const offset = await readOut(page).textContent()
    test.info().annotations.push({
      type: scene,
      description: `average ${average.toFixed(2)} nits, EV100 needed ${r.ev100.toFixed(2)}, f/${camera.fNumber} ${camera.shutterAngle} deg ${camera.frameRate} fps ND ${camera.ndStops}: ISO ${camera.iso} -> ${after.iso.toFixed(1)}; Exposure "${offset}"; note "${text}"`,
    })
    // The reading in split view is the one Auto took in the editor layout (the same render), to well within a hundredth of a stop.
    expect(Math.abs(Math.log2(after.iso / r.iso))).toBeLessThan(0.01)
    if (r.clampedStops === 0) expect(text).toBe('')
    else expect(text).toMatch(r.clampedStops < 0 ? /^Still \d+\.\d stops? over at ISO 50\./ : /^Still \d+\.\d stops? under at ISO 25600\./)
    // Auto picks the nearest third-stop ISO (`autoIso`), so the average lands within 1/6 stop of grey, no closer (0.01 for rounding).
    if (r.clampedStops === 0) expect(Math.abs(Math.log2((average * cameraExposureScale(ev100Of(after))) / 0.18))).toBeLessThan(1 / 6 + 0.01)
  })
}

// ---- Touch: a portrait tablet, where the settings drawer is narrow ----

test.describe('portrait tablet', () => {
  test.use({ viewport: { width: 834, height: 1194 }, hasTouch: true })

  test('the exposure group: every control at least 44 px, nothing scrolls sideways, and the clamp note does not push the buttons out', async ({ page }) => {
    const s = groundOnly({ fNumber: 1.4, shutterAngle: 180, iso: 800, ndStops: 0 })
    await openSceneDocument(page, s.doc)
    await settled(page)
    await selectNode(page, 'Camera 1')
    const panel = page.getByRole('complementary', { name: 'Settings', exact: true })
    const group = panel.getByRole('group', { name: 'Camera exposure' })
    await expect(group).toBeVisible()
    await press(page, 'Auto ISO')
    await expect(note(page)).toHaveText(/^Still \d+\.\d stops over at ISO 50\./, { timeout: 30_000 })
    const measured = await group.evaluate((g) => {
      const panelEl = g.closest('[aria-label="Settings"]') as HTMLElement
      const p = panelEl.getBoundingClientRect()
      const controls = [...g.querySelectorAll<HTMLElement>('button, input, select')].map((el) => {
        const r = el.getBoundingClientRect()
        return { name: el.getAttribute('aria-label') ?? el.textContent ?? '', width: r.width, height: r.height, left: r.left, right: r.right }
      })
      // Screen-reader-only text is clipped to 1 px on purpose: not something that scrolls.
      const sideways = [panelEl, ...panelEl.querySelectorAll<HTMLElement>('*')].filter((e) => !e.classList.contains('sr-only') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').length
      return { panel: { left: p.left, right: p.right, scrollWidth: panelEl.scrollWidth, clientWidth: panelEl.clientWidth }, controls, sideways }
    })
    expect(measured.controls.length).toBeGreaterThan(15)
    expect(measured.controls.filter((c) => c.width < 44 || c.height < 44)).toEqual([])
    expect(measured.sideways).toBe(0)
    expect(measured.panel.scrollWidth).toBeLessThanOrEqual(measured.panel.clientWidth)
    for (const name of ['Auto ISO', 'Copy to viewer']) {
      const c = measured.controls.find((x) => x.name === name)!
      expect(c.left).toBeGreaterThanOrEqual(measured.panel.left)
      expect(c.right).toBeLessThanOrEqual(measured.panel.right)
    }
  })
})
