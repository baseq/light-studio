import { type Page } from '@playwright/test'
import { cameraEv100, cameraExposureScale, evForAverageLuminance, shutterSeconds } from '../src/core/optics/exposure.js'
import { FALSE_COLOUR_BANDS, MID_GREY_EXPOSED, bandPercentText, bandStopsText, falseColourOf, stopsFromGrey, videoSignalPercent } from '../src/core/optics/falseColour.js'
import { ACTION_SAFE, TITLE_SAFE, deliveryFrame } from '../src/core/optics/frame.js'
import { test, expect, activate, addRing, ALL_TIERS, chooseLayout, closeEnvironment, deselect, fill, frameCount, framesRenderedDuring, importModel, isOn, nodeIdOf, openSceneDocument, pagePixels, pickOnAddRing, press, rendererMemory, ringItem, runAtTier, savedToStorage, sceneNodes, selectNode, settled, storedNodes, tierTitle, turnToward, viewRects, type PageRect } from './helpers.js'
import { dofScene, type SceneBuilder } from './dofScenes.js'

// The camera view's display pass (exposure, ACES Filmic, false colour from the Rec. 709 video signal) and its frame guides (Task 6). Display
// values are read from the canvas as a frame drawn now shows them (`canvasPixels`), or from the display pass applied to stored texels
// (`displayRow`); the shader's signal is read with `cameraSignalAt` / `displayRow(…, 'signal')`; predictions come from src/core/optics.

type Point = { x: number; y: number }
type Rgb = [number, number, number]
type Hook = {
  displayRow(texels: (number | string)[][], exposure: number, output: 'display' | 'false-colour' | 'signal'): number[] | null
  falseColourOfSignals(signals: number[]): number[] | null
  canvasPixels(r: PageRect): { x: number; y: number; width: number; height: number; data: number[] } | null
  canvasDigest(r: PageRect): { hash: number; bytes: number } | null
  cameraSignalAt(p: Point): { signal: number; clipped: boolean } | null
  viewStats(): { imageAllocations: number; cameraImageWidth: number; cameraImageHeight: number }
  screenPointOf(id: string): Point | null
  cameraScreenPointAtWorld(w: { x: number; y: number; z: number }): Point | null
  screenPointAt(w: { x: number; y: number; z: number }): Point
  cameraLuminanceAt(p: Point): number | null
  cameraImageLuminance(r: PageRect): { values: number[] } | null
  meterAverage(view: 'editor' | 'camera'): number | null
  cameraPipeline(): string
  programs(): number
  loseContext(): boolean
  restoreContext(): void
  contextLost(): boolean
  requestFrame(): void
}
const hook = <K extends keyof Hook>(page: Page, method: K, ...args: Parameters<Hook[K]>): Promise<ReturnType<Hook[K]>> =>
  page.evaluate(
    ([m, a]) => {
      const h = (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E
      return h[m]!(...a)
    },
    [method, args] as [string, unknown[]],
  ) as Promise<ReturnType<Hook[K]>>

const band = (name: string) => FALSE_COLOUR_BANDS.find((b) => b.name === name)!
const bytes = (rgb: readonly number[]): Rgb => rgb.map((v) => Math.round(v * 255)) as Rgb
const near = (a: readonly number[], b: readonly number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance)
/** The signal of a neutral exposed value (core). */
const neutral = (L: number) => videoSignalPercent(L, L, L)
/** The exposed value of a neutral surface `stops` from 18% grey. */
const greyAt = (stops: number) => MID_GREY_EXPOSED * 2 ** stops

/** Whether this browser has the linear pipeline (the display pass); required on desktop. */
async function linear(page: Page): Promise<boolean> {
  const pipeline = await hook(page, 'cameraPipeline')
  if (pipeline === 'linear') return true
  if (test.info().project.name === 'desktop') throw new Error('the linear camera-view pipeline (half-float targets) is required on desktop')
  return false
}

/** Opens a scene document in a layout and waits for it to settle; false (skip) without the linear pipeline. */
async function open(page: Page, s: SceneBuilder, layout: 'Camera view' | 'Split view' = 'Split view'): Promise<boolean> {
  await openSceneDocument(page, s.doc)
  await chooseLayout(page, layout, 20_000)
  await settled(page)
  return linear(page)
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

async function setFalseColour(page: Page, on: boolean) {
  if ((await isOn(page, 'False colour')) !== on) await press(page, 'False colour')
  await expect.poll(() => isOn(page, 'False colour')).toBe(on)
  await settled(page)
}

/** Edits the camera node of a scene document before it is opened. */
function camera(s: SceneBuilder): Record<string, unknown> {
  return s.doc.nodes.camera as Record<string, unknown>
}

/** The camera's f-number, 180 degrees at 24 fps, ISO 100, with the ND (at least 0) that makes its EV100 exactly `ev`; returns the ND. */
function exposeAt(s: SceneBuilder, ev: number): number {
  const n = camera(s).fNumber as number
  const nd = ev - cameraEv100(n, shutterSeconds(180, 24), 100, 0)
  expect(nd, 'an ND of at least 0 reaches this EV at this f-number').toBeGreaterThanOrEqual(0)
  Object.assign(camera(s), { iso: 100, shutterAngle: 180, frameRate: 24, ndStops: nd })
  expect(cameraEv100(n, shutterSeconds(180, 24), 100, nd)).toBeCloseTo(ev, 9)
  return nd
}

/** A sun straight overhead: perpendicular to the ground, so its 100 000 lux are the ground's illuminance. */
const OVERHEAD = { x: 0, y: 10, z: 0.001 }
/** A sun up and to the left, behind the box: its shadow falls toward the camera. cos 0.80 to the vertical. */
const ANGLED = { x: -4, y: 6, z: -2 }

/**
 * A sun of 100 000 lux, a white box and a grey sphere on the 18% ground, and a camera at 1.6 m, 4.5 m back, looking at the box. No
 * environment: the sky is empty (uncovered, black).
 */
function sunlit(sun = OVERHEAD): SceneBuilder {
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 35, fNumber: 16, focusDistance: 4.5 }, sun)
  s.prop('box', { x: -0.6, y: 0.4, z: 0 }, { x: 0.8, y: 0.8, z: 0.8 }, '#ffffff')
  s.prop('sphere', { x: 0.8, y: 0.4, z: 0.3 }, { x: 0.8, y: 0.8, z: 0.8 }, '#808080')
  return s
}
/** Luminance of the 18% ground under 100 000 lux from straight above: E rho / pi. */
const GROUND_NITS = (100_000 * 0.18) / Math.PI

// ---- The display pass against the editor view ----

test('the two views agree on a mid-grey surface at equal exposure within 2 of 255, and one stop of exposure doubles linear light', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 14)
  s.doc.environment = { ...(s.doc.environment as object), exposureEv: 14 }
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  await press(page, 'Lit')
  await settled(page)
  const ground = { x: 0.3, y: 0, z: 1.5 }
  const editor = await canvasAt(page, await hook(page, 'screenPointAt', ground))
  const cam = await canvasAt(page, (await hook(page, 'cameraScreenPointAtWorld', ground))!)
  test.info().annotations.push({ type: 'mid grey', description: `editor ${editor} camera ${cam}` })
  expect(Math.max(...cam)).toBeGreaterThan(30)
  expect(Math.max(...cam)).toBeLessThan(230)
  expect(near(editor, cam, 2), `${editor} vs ${cam}`).toBe(true)
  // Exposure multiplies scene-linear radiance before the curve: radiance 2L at exposure x shows exactly as L at 2x.
  for (const L of [0.01, 0.1, 0.5, 3]) {
    const a = (await hook(page, 'displayRow', [[2 * L, 2 * L, 2 * L, 1]], 0.5, 'display'))!
    const b = (await hook(page, 'displayRow', [[L, L, L, 1]], 1, 'display'))!
    expect(a.slice(0, 3)).toEqual(b.slice(0, 3))
  }
})

// ---- False colour: the Rec. 709 video signal ----

test("the shader's signal is the core Rec. 709 signal from 5 stops under to 3 over grey; each band centre shows its colour, between bands grey at the signal; edges as in the table", async ({ page }) => {
  await openSceneDocument(page, sunlit().doc)
  await chooseLayout(page, 'Camera view', 20_000)
  await settled(page)
  if (!(await linear(page))) return test.skip(true, 'no linear pipeline')
  const at = (a: number[], i: number) => [a[i * 4]!, a[i * 4 + 1]!, a[i * 4 + 2]!]
  // The pixel test of the shader's OETF and luma against videoSignalPercent: 33 neutral levels from -5 to +3 stops, at two exposures (the
  // stored radiance times the exposure is what the signal sees), and coloured texels (per-channel OETF, then luma).
  for (const exposure of [1, cameraExposureScale(15)]) {
    const stops = Array.from({ length: 33 }, (_, i) => -5 + i * 0.25)
    const texels = stops.map((s) => [greyAt(s) / exposure, greyAt(s) / exposure, greyAt(s) / exposure, 1])
    const signal = (await hook(page, 'displayRow', texels, exposure, 'signal'))!
    stops.forEach((s, i) => expect(Math.abs(signal[i * 4]! - neutral(greyAt(s))), `${s} stops`).toBeLessThanOrEqual(0.5))
  }
  const coloured = [[0.5, 0.1, 0.02, 1], [0.01, 0.3, 0.9, 1], [0.0, 0.0, 0.017, 1], [0.6, 0.6, 0.6, 0.5]]
  const cs = (await hook(page, 'displayRow', coloured, 1, 'signal'))!
  coloured.forEach((t, i) => expect(Math.abs(cs[i * 4]! - videoSignalPercent(t[0]!, t[1]!, t[2]!)), `${t}`).toBeLessThanOrEqual(0.5))
  // Each band's centre (the neutral value whose signal is the centre, from the core inverse) shows the band's colour; the middle of each gap
  // shows grey at the signal's level.
  const centres = FALSE_COLOUR_BANDS.map((b) => greyAt(stopsFromGrey((b.from + b.to) / 2)))
  const gaps = FALSE_COLOUR_BANDS.slice(1).map((b, k) => (FALSE_COLOUR_BANDS[k]!.to + b.from) / 2).filter((_, k) => FALSE_COLOUR_BANDS[k + 1]!.from - FALSE_COLOUR_BANDS[k]!.to > 1)
  expect(gaps.length).toBeGreaterThan(0)
  const gapValues = gaps.map((g) => greyAt(stopsFromGrey(g)))
  const row = [...centres, ...gapValues].map((v) => [v, v, v, 1])
  const fc = (await hook(page, 'displayRow', row, 1, 'false-colour'))!
  const sig = (await hook(page, 'displayRow', row, 1, 'signal'))!
  FALSE_COLOUR_BANDS.forEach((b, i) => expect(near(at(fc, i), bytes(b.rgb), 1), `${b.name}: ${at(fc, i)}`).toBe(true))
  gaps.forEach((g, k) => {
    const i = centres.length + k
    const c = at(fc, i)
    expect(c[0]).toBe(c[1])
    expect(c[1]).toBe(c[2])
    expect(Math.abs(c[0]! - (sig[i * 4]! / 100) * 255), `gap at ${g}%`).toBeLessThanOrEqual(1)
    expect(Math.abs(sig[i * 4]! - g)).toBeLessThan(0.5)
  })
  // Band edges: inclusive at the lower bound, exclusive at the upper, except the last band, which includes 100.
  const edges: number[] = []
  for (const b of FALSE_COLOUR_BANDS) edges.push(b.from, b.from - 0.001, b.to, b.to - 0.001)
  edges.push(100, 0)
  const lookup = (await hook(page, 'falseColourOfSignals', edges))!
  edges.forEach((e, i) => {
    const want = falseColourOf(e)
    const expected = want ? bytes(want) : ([0, 0, 0].map(() => Math.round((e / 100) * 255)) as Rgb)
    expect(near(at(lookup, i), expected, 1), `edge ${e}: ${at(lookup, i)} vs ${expected}`).toBe(true)
  })
})

test('clipped and non-finite pixels read red whatever the exposure; over Rec. 709 white reads red; black, deep shadow and uncovered pixels purple', async ({ page }) => {
  await openSceneDocument(page, sunlit().doc)
  await chooseLayout(page, 'Camera view', 20_000)
  await settled(page)
  if (!(await linear(page))) return test.skip(true, 'no linear pipeline')
  const red = bytes(band('red').rgb)
  const purple = bytes(band('purple').rgb)
  const ev = cameraExposureScale(30) // so dark that the exposed value alone would be purple
  const clipped = [[65504, 65504, 65504, 1], [65000, 10, 10, 1], ['Infinity', 0, 0, 1], ['NaN', 'NaN', 'NaN', 1], [32752, 32752, 32752, 0.5]]
  const row = (await hook(page, 'displayRow', clipped, ev, 'false-colour'))!
  clipped.forEach((t, i) => expect(near(row.slice(i * 4, i * 4 + 3), red, 1), `${t}`).toBe(true))
  const L = (stops: number) => [greyAt(stops), greyAt(stops), greyAt(stops), 1]
  const levels = (await hook(page, 'displayRow', [L(2.5), L(2.3), [0, 0, 0, 1], L(-5.5), [0, 0, 0, 0]], 1, 'false-colour'))!
  expect(near(levels.slice(0, 3), red, 1), '2.5 stops over').toBe(true)
  expect(near(levels.slice(4, 7), bytes(band('yellow').rgb), 1), '2.3 stops over').toBe(true)
  for (let i = 2; i < 5; i++) expect(near(levels.slice(i * 4, i * 4 + 3), purple, 1), `texel ${i}`).toBe(true)
})

/** The camera node's ISO and ND, set through the inspector. */
async function setIsoNd(page: Page, iso: number, nd: number) {
  await selectNode(page, 'Camera 1')
  await fill(page, 'ISO', String(iso))
  await fill(page, 'ND value', String(nd))
  await deselect(page)
  await settled(page)
}

/**
 * A legend swatch's computed CSS colour equals a shader-drawn colour within one 8-bit step per channel: a component like 0.1 (25.5 of 255)
 * is rounded to 26 by CSS and may be stored as 25 by a GPU.
 */
function expectSameColour(css: string, drawn: readonly number[], name: string) {
  const c = css.match(/\d+/g)!.map(Number)
  for (const k of [0, 1, 2]) expect(Math.abs(c[k]! - drawn[k]!), `${name} channel ${k}: swatch ${css}, drawn ${drawn.join(',')}`).toBeLessThanOrEqual(1)
}

test('in a sunlit scene: the 18% ground exposed by the convention is green; one stop over pink, two orange, three red; two under teal, 5.5 under purple; the legend shows the table and its stops in the colours the pixels have', async ({ page }) => {
  const s = sunlit(ANGLED)
  const nd = exposeAt(s, evForAverageLuminance(GROUND_NITS * (6 / Math.hypot(4, 6, 2))))
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  await setFalseColour(page, true)
  const legend = page.getByRole('region', { name: 'False colour legend' })
  await expect(legend).toBeVisible()
  // It lists the table: each band's name, range and stops, with a swatch whose computed colour is the shader's colour for that band.
  for (const [i, b] of FALSE_COLOUR_BANDS.entries()) {
    const row = legend.getByRole('listitem').filter({ hasText: b.name })
    await expect(row).toContainText(bandPercentText(i))
    await expect(row).toContainText(bandStopsText(i))
    const swatch = await row.locator('[data-swatch]').evaluate((el) => getComputedStyle(el).backgroundColor)
    const lookup = (await hook(page, 'falseColourOfSignals', [(b.from + b.to) / 2]))!
    expectSameColour(swatch, lookup, b.name)
  }
  await expect(legend).toContainText("18% grey reads 41% (green). Each band is labelled in stops from 18% grey.")
  const ground = (await hook(page, 'cameraScreenPointAtWorld', { x: 0.2, y: 0, z: 1.5 }))!
  const swatchOf = (name: string) => legend.getByRole('listitem').filter({ hasText: name }).locator('[data-swatch]').evaluate((el) => getComputedStyle(el).backgroundColor)
  // Exposed by the convention: the ground's pixel is green, the very colour of the green swatch.
  const exposed = await canvasAt(page, ground)
  expectSameColour(await swatchOf('green'), exposed, 'green')
  // The empty sky (nothing drawn) is purple, the purple swatch's colour.
  const g = (await viewRects(page)).gate!
  expectSameColour(await swatchOf('purple'), await canvasAt(page, { x: g.x + g.width / 2, y: g.y + 6 }), 'purple')
  // Over and under, with ISO (up) and ND (down).
  const results: string[] = []
  for (const [stops, name] of [[1, 'pink'], [2, 'orange'], [3, 'red'], [-2, 'teal'], [-5.5, 'purple']] as const) {
    await setIsoNd(page, stops > 0 ? 100 * 2 ** stops : 100, stops > 0 ? nd : nd - stops)
    const px = await canvasAt(page, ground)
    const sig = (await hook(page, 'cameraSignalAt', ground))!
    results.push(`${stops} stops: ${px} (${sig.signal.toFixed(2)}%)`)
    expect(near(px, bytes(band(name).rgb), 1), `${stops} stops: ${px}`).toBe(true)
  }
  test.info().annotations.push({ type: 'ground', description: `exposed ${exposed}; ${results.join('; ')}` })
})

for (const tier of ALL_TIERS) test(`an 18% surface exposed by the app's convention reads 40.9% (green)${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier)
  const s = sunlit()
  // The EV100 that lands the 18% ground's luminance (E rho / pi under 100 000 lux from straight above) on the meter's mid grey.
  const ev = evForAverageLuminance(GROUND_NITS)
  exposeAt(s, ev)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  const p = (await hook(page, 'cameraScreenPointAtWorld', { x: 0.2, y: 0, z: 1.5 }))!
  // The scene gives the ground the luminance the calculation assumed, and the convention exposes it to 0.18.
  const nits = (await hook(page, 'cameraLuminanceAt', p))!
  expect(Math.abs(nits / GROUND_NITS - 1)).toBeLessThan(0.02)
  expect(nits * cameraExposureScale(ev)).toBeCloseTo(0.18, 2)
  // The shader's own signal there: 40.9% (core: videoSignalPercent of 0.18), not clipped.
  const sig = (await hook(page, 'cameraSignalAt', p))!
  test.info().annotations.push({ type: '18% grey card', description: `EV100 ${ev.toFixed(3)}, ${nits.toFixed(0)} nits, signal ${sig.signal.toFixed(2)}%` })
  expect(Math.abs(sig.signal - neutral(0.18))).toBeLessThanOrEqual(0.7)
  expect(Math.abs(sig.signal - 40.9)).toBeLessThanOrEqual(0.7)
  expect(sig.clipped).toBe(false)
  // And on screen with false colour on: the green band (where the ground is now: the legend may have taken room from the gate).
  await setFalseColour(page, true)
  const q = (await hook(page, 'cameraScreenPointAtWorld', { x: 0.2, y: 0, z: 1.5 }))!
  expect(near(await canvasAt(page, q), bytes(band('green').rgb), 1)).toBe(true)
})

test('with depth of field, a blurred clipped highlight is marked red where the sensor clipped, though the blur took it under the ceiling', async ({ page }) => {
  // A chrome sphere far behind the focus: the sun's glint on it is clipped in the image, and spread by the blur.
  const s = dofScene({ x: 0, y: 1.2, z: 6 }, { x: 0, y: 1, z: -20 }, { focalLength: 85, fNumber: 1.4, focusDistance: 3 }, { x: 0, y: 6, z: 30 })
  s.prop('sphere', { x: 0, y: 1, z: -20 }, { x: 0.6, y: 0.6, z: 0.6 }, '#ffffff', 'chrome')
  exposeAt(s, 12)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  // False colour first: its legend may take room from the gate, which must not move between finding the glint and reading it.
  await setFalseColour(page, true)
  const g = (await viewRects(page)).gate!
  // Without depth of field: the brightest pixel is clipped (the glint).
  await press(page, 'Depth of field')
  await expect.poll(() => isOn(page, 'Depth of field')).toBe(false)
  await settled(page)
  const centre = (await hook(page, 'cameraScreenPointAtWorld', { x: 0, y: 1, z: -20 }))!
  const box = { x: centre.x - 15, y: centre.y - 15, width: 30, height: 30 }
  const sharp = (await hook(page, 'cameraImageLuminance', box))!
  const peak = sharp.values.indexOf(Math.max(...sharp.values))
  expect(sharp.values[peak]).toBeGreaterThan(60000)
  const ratio = (await viewRects(page)).pixelRatio
  const cols = Math.round(box.width * ratio)
  const glint = { x: Math.floor(box.x * ratio) / ratio + ((peak % cols) + 0.5) / ratio, y: Math.floor(box.y * ratio) / ratio + (Math.floor(peak / cols) + 0.5) / ratio }
  // With depth of field: the composite there is under the ceiling, yet false colour marks it red.
  await press(page, 'Depth of field')
  await expect.poll(() => isOn(page, 'Depth of field')).toBe(true)
  await settled(page)
  expect((await viewRects(page)).gate).toEqual(g)
  const blurred = (await hook(page, 'cameraImageLuminance', { x: glint.x - 0.25, y: glint.y - 0.25, width: 0.5, height: 0.5 }))!
  expect(Math.max(...blurred.values)).toBeLessThan(60000)
  expect((await hook(page, 'cameraSignalAt', glint))!.clipped).toBe(true)
  const px = (await hook(page, 'canvasPixels', { x: glint.x - 0.5 / ratio, y: glint.y - 0.5 / ratio, width: 1 / ratio, height: 1 / ratio }))!
  expect(near(px.data.slice(0, 3), bytes(band('red').rgb), 1), `${px.data.slice(0, 3)} at ${JSON.stringify(glint)} in ${JSON.stringify(g)}`).toBe(true)
})

test('metering and the linear reads are the same with false colour and guides on as off', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 15)
  // A page wide enough for the legend beside the gate on every project: the gate (and the image) stay where they are.
  await page.setViewportSize({ width: 2600, height: 1000 })
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  const { gate } = await viewRects(page)
  const read = async () => ({
    meter: await hook(page, 'meterAverage', 'camera'),
    image: (await hook(page, 'cameraImageLuminance', { x: gate!.x + gate!.width * 0.3, y: gate!.y + gate!.height * 0.6, width: 20, height: 12 }))!.values,
  })
  const off = await read()
  await setFalseColour(page, true)
  for (const name of ['Action safe', 'Title safe', 'Centre cross']) await press(page, name)
  await settled(page)
  expect((await viewRects(page)).gate).toEqual(gate)
  const on = await read()
  expect(off.meter).toBeGreaterThan(0)
  expect(on.meter).toBe(off.meter)
  expect(on.image).toEqual(off.image)
})

test('the editor view is the same render, value for value, with false colour on and off', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  // Read from the canvas's buffer (a page screenshot at a fractional screen scale also shows how the compositor resamples the canvas, which
  // a DOM legend appearing can change), as a digest computed in the page.
  const { editor } = await viewRects(page)
  const off = (await hook(page, 'canvasDigest', editor!))!
  await setFalseColour(page, true)
  expect((await viewRects(page)).editor).toEqual(editor)
  const on = (await hook(page, 'canvasDigest', editor!))!
  expect(on.bytes).toBeGreaterThan(1000)
  expect(on).toEqual(off)
})

/**
 * Resizes the page so the canvas holds the active camera's gate exactly (no bar beside or under it): the false-colour legend then has to take
 * its room from the gate. The camera layout must be shown.
 */
async function leaveNoBars(page: Page, aspect: number) {
  const before = (await viewRects(page)).camera!
  const v = page.viewportSize()!
  const want = Math.round(before.width / aspect)
  await page.setViewportSize({ width: v.width, height: v.height + (want - Math.round(before.height)) })
  await expect.poll(async () => Math.abs((await viewRects(page)).camera!.height - want)).toBeLessThanOrEqual(1)
  await settled(page)
}

test('false colour renders nothing while idle, toggling it draws exactly one frame and toggling a guide none; no new program or memory per frame', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  // The guides' toggles are in the camera's drawer (the Camera ring's Frame guides opens it): open throughout, so the views keep one size.
  await pickOnAddRing(page, 'Frame guides')
  await expect(page.getByRole('button', { name: 'Action safe', exact: true })).toBeVisible()
  await settled(page)
  // The toggle is the Camera ring's "False colour", a 44 px target.
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  const box = (await ringItem(addRing(page), 'False colour').boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Escape')
  await expect(addRing(page)).toHaveCount(0)
  await setFalseColour(page, true)
  await setFalseColour(page, false)
  // Frames drawn first, as below: depth of field frees its targets once it finds every blur circle under a pixel here (a large gate, the
  // iPad's), which a first frame may not have decided yet. The memory compared is the settled one.
  for (let i = 0; i < 30; i++) await hook(page, 'requestFrame')
  await settled(page)
  const programs = await hook(page, 'programs')
  const memory = await rendererMemory(page)
  const before = await frameCount(page)
  await press(page, 'False colour')
  await expect.poll(() => isOn(page, 'False colour')).toBe(true)
  await settled(page)
  expect((await frameCount(page)) - before).toBe(1)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  const beforeGuides = await frameCount(page)
  for (const name of ['Action safe', 'Title safe', 'Centre cross']) {
    await press(page, name)
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
  }
  await expect(page.getByTestId('frame-guide-centre')).toBeVisible()
  expect(await framesRenderedDuring(page, 30)).toBe(0)
  expect(await frameCount(page)).toBe(beforeGuides)
  // Thirty frames and two toggles later: the same programs (false colour is a uniform) and the same GPU memory.
  for (let i = 0; i < 30; i++) await hook(page, 'requestFrame')
  await settled(page)
  await setFalseColour(page, false)
  await setFalseColour(page, true)
  expect(await hook(page, 'programs')).toBe(programs)
  await setFalseColour(page, false)
  expect(await rendererMemory(page)).toEqual(memory)
})

test('where the legend shrinks the gate, toggling false colour reallocates the image, settles, renders nothing while idle, and gives the memory back', async ({ page }, testInfo) => {
  // At the canvas size this was written for (the classic screen's canvas: its toolbar and side panels taken from the window). In the stage
  // screen's full-window camera view on the tablets the depth of field's working image is capped (its `mask` target exists only then), and
  // after the legend's reallocation the change test's `hash-0` target is not made again until it is needed, so the round trip ends one
  // texture lighter: memory goes down, not up (no leak), but not back to the same count this test pins.
  const classic: Record<string, { width: number; height: number }> = { desktop: { width: 880, height: 804 }, ipad: { width: 634, height: 738 }, 'android-tablet': { width: 578, height: 616 } }
  if (classic[testInfo.project.name]) await page.setViewportSize(classic[testInfo.project.name]!)
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  await leaveNoBars(page, 1.5)
  // Settled first (see the test above: depth of field may free its targets on a later frame).
  for (let i = 0; i < 30; i++) await hook(page, 'requestFrame')
  await settled(page)
  const off = (await viewRects(page)).gate!
  const memory = await rendererMemory(page)
  const allocations = (await hook(page, 'viewStats')).imageAllocations
  await setFalseColour(page, true)
  const on = (await viewRects(page))
  expect(on.gate!.height).toBeLessThan(off.height - 20) // the legend took its room from the gate
  expect((await hook(page, 'viewStats')).imageAllocations).toBeGreaterThan(allocations)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  await setFalseColour(page, false)
  expect((await viewRects(page)).gate).toEqual(off)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  expect(await rendererMemory(page)).toEqual(memory)
})

test('the legend: every row and the help text inside its room, never over the gate, in the camera layout and split, in both orientations on the tablets', async ({ page }, testInfo) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  await setFalseColour(page, true)
  const inside = (b: { x: number; y: number; width: number; height: number }, r: { x: number; y: number; width: number; height: number }) =>
    b.x >= r.x - 0.5 && b.y >= r.y - 0.5 && b.x + b.width <= r.x + r.width + 0.5 && b.y + b.height <= r.y + r.height + 0.5
  const check = async (label: string) => {
    await settled(page)
    const legend = page.getByRole('region', { name: 'False colour legend' })
    await expect(legend).toBeVisible()
    const room = (await legend.boundingBox())!
    const { gate, camera } = await viewRects(page)
    expect(inside(room, camera!), `${label}: legend in the camera view`).toBe(true)
    const overlaps = room.x < gate!.x + gate!.width - 0.5 && gate!.x < room.x + room.width - 0.5 && room.y < gate!.y + gate!.height - 0.5 && gate!.y < room.y + room.height - 0.5
    expect(overlaps, `${label}: legend over the gate`).toBe(false)
    const parts = [...(await legend.getByRole('listitem').all()), legend.locator('p')]
    expect(parts).toHaveLength(FALSE_COLOUR_BANDS.length + 1)
    for (const part of parts) {
      const b = (await part.boundingBox())!
      expect(inside(b, room), `${label}: ${await part.textContent()} ${JSON.stringify(b)} in ${JSON.stringify(room)}`).toBe(true)
    }
  }
  await check('camera')
  await chooseLayout(page, 'Split view')
  await check('split')
  if (testInfo.project.name !== 'desktop') {
    const v = page.viewportSize()!
    await page.setViewportSize({ width: v.height, height: v.width })
    await expect.poll(async () => (await viewRects(page)).camera!.width).toBeLessThan(v.width - 50)
    await check('portrait split')
    await chooseLayout(page, 'Camera view')
    await check('portrait camera')
  }
})

test('beside the gate (a page wide enough for a side bar): the legend column holds every row and the help text, and does not cover the gate', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 15)
  // Camera layout on a 2600 by 1000 page: the 3:2 gate fills the height, leaving side bars over 300 px wide and no bar under it.
  await page.setViewportSize({ width: 2600, height: 1000 })
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  await setFalseColour(page, true)
  const legend = page.getByRole('region', { name: 'False colour legend' })
  await expect(legend).toBeVisible()
  const room = (await legend.boundingBox())!
  const { gate, camera } = await viewRects(page)
  // Beside it: to the right of the gate, inside the camera view.
  expect(room.x).toBeGreaterThanOrEqual(gate!.x + gate!.width - 0.5)
  expect(room.x + room.width).toBeLessThanOrEqual(camera!.x + camera!.width + 0.5)
  expect(await legend.getByRole('list').evaluate((el) => el.className)).toContain('flex-col')
  const parts = [...(await legend.getByRole('listitem').all()), legend.locator('p')]
  expect(parts).toHaveLength(FALSE_COLOUR_BANDS.length + 1)
  for (const part of parts) {
    const b = (await part.boundingBox())!
    const inside = b.x >= room.x - 0.5 && b.y >= room.y - 0.5 && b.x + b.width <= room.x + room.width + 0.5 && b.y + b.height <= room.y + room.height + 0.5
    expect(inside, `${await part.textContent()} ${JSON.stringify(b)} in ${JSON.stringify(room)}`).toBe(true)
  }
  // Every row's own content fits on its line (nothing clipped by the column's width).
  for (const row of await legend.getByRole('listitem').all()) expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})

// ---- Frame guides ----

const GUIDES = ['gate', '16:9', '1.85:1', '2.39:1', '4:3'] as const
const GUIDE_LABEL: Record<(typeof GUIDES)[number], string> = { gate: 'Whole gate', '16:9': '16:9', '1.85:1': '1.85:1', '2.39:1': '2.39:1', '4:3': '4:3' }

async function chooseGuide(page: Page, guide: (typeof GUIDES)[number]) {
  await selectNode(page, 'Camera 1')
  await page.getByLabel('Frame guide', { exact: true }).selectOption({ label: GUIDE_LABEL[guide] })
  await deselect(page)
}

/** The guide elements' boxes against the gate and deliveryFrame (CSS px): within 1 px. */
async function checkGuides(page: Page, sensor: { width: number; height: number }, guide: (typeof GUIDES)[number]) {
  const g = (await viewRects(page)).gate!
  const outline = (await page.getByTestId('gate-outline').boundingBox())!
  for (const [k, v] of Object.entries({ x: g.x, y: g.y, width: g.width, height: g.height })) expect(Math.abs(outline[k as 'x'] - v), `gate ${k}`).toBeLessThanOrEqual(1)
  const f = deliveryFrame(sensor.width, sensor.height, guide)
  const want = { x: g.x + f.x * g.width, y: g.y + f.y * g.height, width: f.width * g.width, height: f.height * g.height }
  const within = (b: { x: number; y: number; width: number; height: number }, w: typeof want, label: string) => {
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(b[k] - w[k]), `${guide} ${label} ${k}: ${b[k]} vs ${w[k]}`).toBeLessThanOrEqual(1)
  }
  if (guide === 'gate') await expect(page.getByTestId('frame-guide-delivery')).toHaveCount(0)
  else within((await page.getByTestId('frame-guide-delivery').boundingBox())!, want, 'delivery')
  for (const [id, k] of [['frame-guide-action-safe', ACTION_SAFE], ['frame-guide-title-safe', TITLE_SAFE]] as const) {
    const safe = { x: want.x + (want.width * (1 - k)) / 2, y: want.y + (want.height * (1 - k)) / 2, width: want.width * k, height: want.height * k }
    within((await page.getByTestId(id).boundingBox())!, safe, id)
  }
  const cross = (await page.getByTestId('frame-guide-centre').boundingBox())!
  expect(Math.abs(cross.x + cross.width / 2 - (want.x + want.width / 2))).toBeLessThanOrEqual(1)
  expect(Math.abs(cross.y + cross.height / 2 - (want.y + want.height / 2))).toBeLessThanOrEqual(1)
}

test('the guide rectangles match deliveryFrame for every guide within 1 px, and follow layout changes, false colour and turning the tablet', async ({ page }, testInfo) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  for (const name of ['Action safe', 'Title safe', 'Centre cross']) await press(page, name)
  const sensor = { width: 36, height: 24 }
  for (const guide of GUIDES) {
    await chooseGuide(page, guide)
    await checkGuides(page, sensor, guide)
  }
  // Follows the gate: split layout, false colour's legend (which may take room from the gate), and turning the tablet.
  await chooseLayout(page, 'Split view')
  await checkGuides(page, sensor, '4:3')
  await setFalseColour(page, true)
  await checkGuides(page, sensor, '4:3')
  await chooseLayout(page, 'Camera view')
  await settled(page)
  await checkGuides(page, sensor, '4:3')
  if (testInfo.project.name !== 'desktop') {
    const v = page.viewportSize()!
    await page.setViewportSize({ width: v.height, height: v.width })
    await expect.poll(async () => (await viewRects(page)).camera!.width).toBeLessThan(v.width - 50)
    await settled(page)
    await checkGuides(page, sensor, '4:3')
    await chooseLayout(page, 'Split view')
    await checkGuides(page, sensor, '4:3')
  }
})

/**
 * The layouts the picture-against-guide check runs in: the camera layout; split at the project's own size (side by side: the canvas fills the
 * window, at least 1024 px wide on every project) and on a narrower page (stacked); and the camera layout sized so the gate fills it, where
 * false colour's legend shrinks the gate.
 */
const MARKER_LAYOUTS = ['camera', 'split', 'split, other size', 'legend shrinks the gate'] as const
/**
 * A page narrow enough for a stacked split (the canvas under 1024 px wide): 880 by 804 on desktop (the canvas the classic screen's toolbar
 * and side panels left of its 1440 by 900 window), 1000 by 700 on the tablet projects (at their own pixel ratios).
 */
const OTHER_SIZE = (project: string) => (project === 'desktop' ? { width: 880, height: 804 } : { width: 1000, height: 700 })

for (const combo of [
  { name: 'full frame with 2.39:1 (letterbox, top edge)', sensor: { width: 36, height: 24 }, guide: '2.39:1' as const, edge: 'top' as const },
  { name: 'a 16:9 sensor with 4:3 (pillarbox, left edge)', sensor: { width: 32, height: 18 }, guide: '4:3' as const, edge: 'left' as const },
]) {
  for (const layout of MARKER_LAYOUTS) {
    for (const tier of ALL_TIERS) test(`a scene marker on the delivery frame's edge lands on the guide's edge in the picture: ${combo.name}, ${layout}${tierTitle(tier)}`, async ({ page }, testInfo) => {
      await runAtTier(page, tier)
      // A small white square facing the camera, 6 m away, in the direction the delivery frame's edge projects to (from src/core/optics).
      const focal = 50
      const dist = 6
      const s = dofScene({ x: 0, y: 1.5, z: dist }, { x: 0, y: 1.5, z: 0 }, { focalLength: focal, fNumber: 16, focusDistance: dist, sensorWidth: combo.sensor.width, sensorHeight: combo.sensor.height }, { x: 0, y: 4, z: 20 })
      exposeAt(s, 14)
      const f = deliveryFrame(combo.sensor.width, combo.sensor.height, combo.guide)
      // Normalised device coordinates of the edge, then the point at the marker's distance.
      const ndc = combo.edge === 'top' ? 1 - 2 * f.y : 2 * f.x - 1
      const halfW = (dist * combo.sensor.width) / (2 * focal)
      const halfH = (dist * combo.sensor.height) / (2 * focal)
      // Against the empty (black) sky: the left-edge marker sits a little above the horizon.
      const at = combo.edge === 'top' ? { x: 0, y: 1.5 + ndc * halfH, z: 0 } : { x: ndc * halfW, y: 1.5 + 0.3 * halfH, z: 0 }
      const size = 0.012 * halfW
      s.prop('plane', at, { x: size, y: size, z: 1 }, '#ffffff')
      if (!(await open(page, s, layout === 'camera' || layout === 'legend shrinks the gate' ? 'Camera view' : 'Split view'))) return test.skip(true, 'no linear pipeline')
      if (layout === 'split, other size') {
        await page.setViewportSize(OTHER_SIZE(testInfo.project.name))
        await expect.poll(async () => (await viewRects(page)).arrangement).toBe('stacked')
      }
      if (layout === 'legend shrinks the gate') {
        await leaveNoBars(page, combo.sensor.width / combo.sensor.height)
        const full = (await viewRects(page)).gate!
        await setFalseColour(page, true)
        expect((await viewRects(page)).gate!.height).toBeLessThan(full.height - 20)
      }
      await settled(page)
      const views = await viewRects(page)
      // The picture with the guide at the whole gate (nothing drawn over it near the marker): the centroid of the pixels that differ from the
      // background around it (the sky: black, or purple in false colour), each counted once, on the page.
      await chooseGuide(page, 'gate')
      await settled(page)
      const want = (await hook(page, 'cameraScreenPointAtWorld', at))!
      const px = await pagePixels(page, { x: want.x - 15, y: want.y - 15, width: 30, height: 30 })
      // Screenshot pixels per CSS px: the screen's pixel ratio (2.25 on the Android tablet, where the renderer's is held to 2).
      const ratio = px.width / 30
      const bg = [px.data[0]!, px.data[1]!, px.data[2]!]
      let sx = 0
      let sy = 0
      let count = 0
      for (let j = 0; j < px.height; j++) {
        for (let i = 0; i < px.width; i++) {
          const k = (j * px.width + i) * 4
          if (Math.abs(px.data[k]! - bg[0]!) + Math.abs(px.data[k + 1]! - bg[1]!) + Math.abs(px.data[k + 2]! - bg[2]!) > 90) {
            sx += i
            sy += j
            count++
          }
        }
      }
      expect(count).toBeGreaterThan(4 * ratio * ratio)
      const centroid = { x: Math.round(want.x - 15) + (sx / count + 0.5) / ratio, y: Math.round(want.y - 15) + (sy / count + 0.5) / ratio }
      // Then the guide: its box's edge is where the marker is.
      await chooseGuide(page, combo.guide)
      const frame = (await page.getByTestId('frame-guide-delivery').boundingBox())!
      const edge = combo.edge === 'top' ? frame.y : frame.x
      const measured = combo.edge === 'top' ? centroid.y : centroid.x
      test.info().annotations.push({ type: 'edge', description: `${views.arrangement}: marker centroid ${measured.toFixed(2)}, guide edge ${edge.toFixed(2)} (CSS px), ${count} px` })
      if (layout === 'split') test.info().annotations.push({ type: 'arrangement', description: views.arrangement ?? '' })
      expect(Math.abs(measured - edge)).toBeLessThanOrEqual(1.5)
    })
  }
}

test('the two split sizes the marker check uses give a side-by-side and a stacked split on this project', async ({ page }, testInfo) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const first = (await viewRects(page)).arrangement
  await page.setViewportSize(OTHER_SIZE(testInfo.project.name))
  await expect.poll(async () => (await viewRects(page)).arrangement).not.toBe(first)
  expect([first, (await viewRects(page)).arrangement].sort()).toEqual(['side-by-side', 'stacked'])
})

// ---- Context loss ----

test('a lost and restored context: both views come back with the same pixels (split, false colour, depth of field, a textured model and an HDRI), without reallocating, then idle, with no console errors', async ({ page }) => {
  const errors: string[] = []
  // Each console error with the phase it came in (set up, lost, restored).
  let phase = 'set up'
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${phase}: ${m.text()} ${JSON.stringify(m.location())}`)
  })
  page.on('pageerror', (e) => errors.push(`${phase}: ${e.message}`))
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  // A cube whose red comes only from its KTX2 base-colour texture (white material): red only while the texture is uploaded.
  await importModel(page, 'e2e/fixtures/cube-ktx2.glb')
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.kind === 'model')).toBe(true)
  const modelName = (await sceneNodes(page)).find((n) => n.kind === 'model')!.name
  const modelId = await nodeIdOf(page, modelName)
  await press(page, 'Lit')
  await press(page, 'Environment')
  await activate(page, page.getByRole('radio', { name: 'Overcast sky', exact: true }))
  await closeEnvironment(page)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { hasEnvironment: boolean } } }).__lightStudioE2E.sceneEnvironment().hasEnvironment), { timeout: 20_000 })
    .toBe(true)
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(/^Camera/)
  // Looking at the model, as the toolbar's camera did (one from the Camera ring arrives aimed 1.6 m over it).
  await turnToward(page, (await sceneNodes(page)).find((n) => n.name === modelName)!.position)
  await deselect(page)
  await chooseLayout(page, 'Split view', 20_000)
  if (!(await linear(page))) return test.skip(true, 'no linear pipeline')
  await expect.poll(() => isOn(page, 'Depth of field')).toBe(true)
  await settled(page)
  // The model in both views (probed in each). In the editor view its texture's red shows, so the probes include a textured surface; the
  // camera view (ISO 800 under the overcast sky) shows it overexposed.
  await savedToStorage(page)
  const stored = (await storedNodes(page)).find((n) => n.name === modelName)!
  const modelEditor = (await hook(page, 'screenPointOf', modelId))!
  const modelCamera = (await hook(page, 'cameraScreenPointAtWorld', stored.transform.position))!
  const red = (c: Rgb) => c[0] > c[1] + 40 && c[0] > c[2] + 40
  expect(red(await canvasAt(page, modelEditor)), `editor ${await canvasAt(page, modelEditor)}`).toBe(true)
  await setFalseColour(page, true)
  const { editor, gate } = await viewRects(page)
  const probes = (r: PageRect) => [[0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.3, 0.75], [0.7, 0.8]].map(([u, v]) => ({ x: r.x + u! * r.width, y: r.y + v! * r.height }))
  const points = [...probes(editor!), modelEditor, ...probes(gate!), modelCamera]
  const read = () => Promise.all(points.map((p) => canvasAt(page, p)))
  const before = await read()
  const memory = await rendererMemory(page)
  const allocations = (await hook(page, 'viewStats')).imageAllocations
  phase = 'lost'
  expect(await hook(page, 'loseContext')).toBe(true)
  await expect(page.getByText('Graphics paused', { exact: true })).toBeVisible()
  phase = 'restored'
  // The browser restores the context asynchronously (a new context from the GPU process: seconds under load). Wait for that event itself,
  // listened for before asking, then for the frames that redraw everything (every program compiled again); by then the pause is gone (it is
  // hidden in the restore event, before any frame: src/engine/graphicsPaused.ts).
  await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')!
    const restored = new Promise<void>((resolve) => canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true }))
    ;(window as unknown as { __lightStudioE2E: { restoreContext(): void } }).__lightStudioE2E.restoreContext()
    await restored
  })
  expect(await hook(page, 'contextLost')).toBe(false)
  await settled(page)
  await expect(page.getByText('Graphics paused', { exact: true })).toBeHidden()
  const after = await read()
  after.forEach((a, i) => expect(near(a, before[i]!, 2), `${i < 6 ? 'editor' : 'camera'} probe ${i % 6}: ${a} vs ${before[i]}`).toBe(true))
  // The page shows them too (not only a frame drawn on request): the camera view is not blank.
  const shownGate = await pagePixels(page, { x: gate!.x + gate!.width * 0.25, y: gate!.y + gate!.height * 0.25, width: 20, height: 20 })
  expect(shownGate.data.some((v, i) => i % 4 !== 3 && v > 0)).toBe(true)
  // Rebuilt in place: the image target was not allocated again, and the renderer holds what it held before.
  expect((await hook(page, 'viewStats')).imageAllocations).toBe(allocations)
  expect(await rendererMemory(page)).toEqual(memory)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  // None in any phase: the import, the HDRI, the camera, the split layout, the first depth-of-field and false-colour frames, the loss and
  // the restore.
  expect(errors).toEqual([])
})
