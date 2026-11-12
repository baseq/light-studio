import { expect, test, type Page } from '@playwright/test'
import { cameraEv100, cameraExposureScale, evForAverageLuminance, shutterSeconds } from '../src/core/optics/exposure.js'
import { FALSE_COLOUR_BANDS, displaySignalPercent, falseColourOf } from '../src/core/optics/falseColour.js'
import { ACTION_SAFE, TITLE_SAFE, deliveryFrame } from '../src/core/optics/frame.js'
import { activate, chooseLayout, deselect, fill, framesRenderedDuring, frameCount, importModel, openSceneDocument, pagePixels, press, rendererMemory, settled, viewRects, type PageRect } from './helpers.js'
import { dofScene, type SceneBuilder } from './dofScenes.js'

// The camera view's display pass (exposure, ACES Filmic, false colour) and its frame guides (Task 6). Display values are read from the canvas
// as a frame drawn now shows them (`canvasPixels`), or from the display pass applied to stored texels (`displayRow`); predictions come from
// src/core/optics.

type Point = { x: number; y: number }
type Rgb = [number, number, number]
type Hook = {
  displayRow(texels: (number | string)[][], exposure: number, output: 'display' | 'false-colour' | 'signal'): number[] | null
  falseColourOfSignals(signals: number[]): number[] | null
  canvasPixels(r: PageRect): { x: number; y: number; width: number; height: number; data: number[] } | null
  cameraScreenPointAtWorld(w: { x: number; y: number; z: number }): Point | null
  screenPointAt(w: { x: number; y: number; z: number }): Point
  cameraLuminanceAt(p: Point): number | null
  cameraImageLuminance(r: PageRect): { values: number[] } | null
  meterAverage(view: 'editor' | 'camera'): number | null
  cameraPipeline(): string
  programs(): number
  loseContext(): boolean
  restoreContext(): void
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
const signalOf = (rgb: readonly number[]) => displaySignalPercent(rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255)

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
  const button = page.getByRole('button', { name: 'False colour', exact: true })
  if ((await button.getAttribute('aria-pressed')) !== String(on)) await activate(page, button)
  await expect(button).toHaveAttribute('aria-pressed', String(on))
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

// ---- False colour ----

test('a grey ramp through the display pass: each band centre shows its colour, pixels between bands are grey at their own level; band edges as in the table', async ({ page }) => {
  await openSceneDocument(page, sunlit().doc)
  await chooseLayout(page, 'Camera view', 20_000)
  await settled(page)
  if (!(await linear(page))) return test.skip(true, 'no linear pipeline')
  // A dense ramp of radiances (geometric, 1e-5 to 60 000 nits at exposure 1, and 0) and the signal the display pass gives each.
  const n = 2048
  const radiance = [0, ...Array.from({ length: n - 1 }, (_, i) => 1e-5 * (6e9 ** (i / (n - 2))))]
  const texels = radiance.map((v) => [v, v, v, 1])
  const signal = (await hook(page, 'displayRow', texels, 1, 'signal'))!
  const display = (await hook(page, 'displayRow', texels, 1, 'display'))!
  const coloured = (await hook(page, 'displayRow', texels, 1, 'false-colour'))!
  const at = (a: number[], i: number) => [a[i * 4]!, a[i * 4 + 1]!, a[i * 4 + 2]!]
  const sig = (i: number) => signal[i * 4]!
  // The shader's signal is the core definition applied to the display pixel (within the 8-bit rounding of the display value).
  for (let i = 0; i < n; i += 37) expect(Math.abs(sig(i) - signalOf(at(display, i)))).toBeLessThan(0.25)
  expect(sig(0)).toBe(0)
  const nearest = (target: number) => {
    let best = 0
    for (let i = 1; i < n; i++) if (Math.abs(sig(i) - target) < Math.abs(sig(best) - target)) best = i
    return best
  }
  for (const b of FALSE_COLOUR_BANDS) {
    const i = nearest((b.from + b.to) / 2)
    expect(Math.abs(sig(i) - (b.from + b.to) / 2), b.name).toBeLessThan((b.to - b.from) / 4)
    expect(near(at(coloured, i), bytes(b.rgb), 1), `${b.name}: ${at(coloured, i)} vs ${bytes(b.rgb)}`).toBe(true)
  }
  // Between bands (the middle of each gap): grey at the pixel's own level.
  const gaps = FALSE_COLOUR_BANDS.slice(1).map((b, k) => [FALSE_COLOUR_BANDS[k]!.to, b.from] as const).filter(([a, b]) => b - a > 1)
  expect(gaps.length).toBeGreaterThan(0)
  for (const [a, b] of gaps) {
    const i = nearest((a + b) / 2)
    const c = at(coloured, i)
    expect(c[0]).toBe(c[1])
    expect(c[1]).toBe(c[2])
    expect(Math.abs(c[0]! - (sig(i) / 100) * 255), `gap ${a}-${b}`).toBeLessThanOrEqual(1)
  }
  // Every pixel of the ramp shows exactly the core table's answer for its own signal (or grey at it).
  for (let i = 0; i < n; i++) {
    const want = falseColourOf(sig(i))
    const expected = want ? bytes(want) : ([0, 0, 0].map(() => Math.round((sig(i) / 100) * 255)) as Rgb)
    expect(near(at(coloured, i), expected, 1), `signal ${sig(i)}`).toBe(true)
  }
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
  expect(near(at(lookup, edges.length - 2), bytes(band('red').rgb), 1)).toBe(true) // 100 is red
})

test('clipped and non-finite pixels read red, deep shadow and uncovered (black) pixels purple, whatever the exposure', async ({ page }) => {
  await openSceneDocument(page, sunlit().doc)
  await chooseLayout(page, 'Camera view', 20_000)
  await settled(page)
  if (!(await linear(page))) return test.skip(true, 'no linear pipeline')
  const red = bytes(band('red').rgb)
  const purple = bytes(band('purple').rgb)
  const ev = cameraExposureScale(30) // so dark that tone mapping alone would never reach the top band
  const clipped = [[65504, 65504, 65504, 1], [65000, 10, 10, 1], ['Infinity', 0, 0, 1], ['NaN', 'NaN', 'NaN', 1], [32752, 32752, 32752, 0.5]]
  const row = (await hook(page, 'displayRow', clipped, ev, 'false-colour'))!
  clipped.forEach((t, i) => expect(near(row.slice(i * 4, i * 4 + 3), red, 1), `${t}`).toBe(true))
  // Not clipped but very bright: the top of the tone curve, red too; and black, deep shadow and nothing drawn: purple.
  const dark = (await hook(page, 'displayRow', [[1e6 / 1e3, 1e3, 1e3, 1], [0, 0, 0, 1], [1e-4, 1e-4, 1e-4, 1], [0, 0, 0, 0]], 1, 'false-colour'))!
  expect(near(dark.slice(0, 3), red, 1)).toBe(true)
  for (let i = 1; i < 4; i++) expect(near(dark.slice(i * 4, i * 4 + 3), purple, 1), `texel ${i}`).toBe(true)
})

test('in a sunlit scene: correctly exposed the bands are plausible, three stops over the white box is red, five stops under the ground is purple, the empty sky purple; the legend shows the table in the colours the pixels have', async ({ page }) => {
  const s = sunlit(ANGLED)
  const nd = exposeAt(s, evForAverageLuminance(GROUND_NITS * (6 / Math.hypot(4, 6, 2))))
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  await setFalseColour(page, true)
  const g = (await viewRects(page)).gate!
  const legend = page.getByRole('region', { name: 'False colour legend' })
  await expect(legend).toBeVisible()
  // The legend is beside or under the gate, never over it, and inside the camera view.
  const lb = (await legend.boundingBox())!
  const camera = (await viewRects(page)).camera!
  const overlaps = lb.x < g.x + g.width - 0.5 && g.x < lb.x + lb.width - 0.5 && lb.y < g.y + g.height - 0.5 && g.y < lb.y + lb.height - 0.5
  expect(overlaps, `legend ${JSON.stringify(lb)} gate ${JSON.stringify(g)}`).toBe(false)
  expect(lb.y + lb.height).toBeLessThanOrEqual(camera.y + camera.height + 0.5)
  // It lists the table: each band's name and range, with a swatch whose computed colour is the shader's colour for that band.
  for (const b of FALSE_COLOUR_BANDS) {
    const row = legend.getByRole('listitem').filter({ hasText: b.name })
    await expect(row).toContainText(`${b.from}–${b.to}%`)
    const swatch = await row.locator('[data-swatch]').evaluate((el) => getComputedStyle(el).backgroundColor)
    const lookup = (await hook(page, 'falseColourOfSignals', [(b.from + b.to) / 2]))!
    expect(swatch, b.name).toBe(`rgb(${lookup[0]}, ${lookup[1]}, ${lookup[2]})`)
  }
  await expect(legend).toContainText('Percent of display signal after tone mapping')
  // The empty sky (uncovered: black, 0%) is purple, and so is the pixel the shader makes; the swatch's colour is that pixel's.
  const sky = { x: g.x + g.width / 2, y: g.y + 6 }
  const skyPixel = await canvasAt(page, sky)
  const purpleSwatch = await legend.getByRole('listitem').filter({ hasText: 'purple' }).locator('[data-swatch]').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(purpleSwatch).toBe(`rgb(${skyPixel.join(', ')})`)
  // Sunlit ground and the shadow under the box sit in different bands (or grey levels).
  const sunGround = await canvasAt(page, (await hook(page, 'cameraScreenPointAtWorld', { x: 0.2, y: 0, z: 1.5 }))!)
  const shadow = await canvasAt(page, (await hook(page, 'cameraScreenPointAtWorld', { x: 0, y: 0, z: 0.5 }))!)
  test.info().annotations.push({ type: 'exposed', description: `sunlit ground ${sunGround}, shadow ${shadow}, sky ${skyPixel}` })
  expect(near(sunGround, shadow, 8)).toBe(false)
  // Three stops over: the white box's sunlit top is red.
  const top = (await hook(page, 'cameraScreenPointAtWorld', { x: -0.6, y: 0.8, z: 0 }))!
  await activate(page, page.getByRole('treeitem', { name: 'Camera 1', exact: true }))
  await fill(page, 'ISO', '800')
  await deselect(page)
  await settled(page)
  const over = await canvasAt(page, top)
  expect(near(over, bytes(band('red').rgb), 1), `${over}`).toBe(true)
  // Five stops under (ISO 100, five stops more ND): the sunlit ground is purple (deep shadow).
  await activate(page, page.getByRole('treeitem', { name: 'Camera 1', exact: true }))
  await fill(page, 'ISO', '100')
  await fill(page, 'ND value', String(nd + 5))
  await deselect(page)
  await settled(page)
  const under = await canvasAt(page, (await hook(page, 'cameraScreenPointAtWorld', { x: 0.2, y: 0, z: 1.5 }))!)
  test.info().annotations.push({ type: 'over and under', description: `box top +3 stops ${over}; ground -5 stops ${under}` })
  expect(near(under, bytes(band('purple').rgb), 1), `${under}`).toBe(true)
})

test('an 18% surface exposed by the app\'s convention for its luminance reads green', async ({ page }) => {
  // Expected to fail, by ruling: the app's exposure maps the meter's mid grey to 18% linear, which ACES Filmic (with three's 1/0.6) and the
  // sRGB transfer put at about 49.9% of display signal, between green (38-42) and pink (52-56). Reported for the controller; not tuned.
  test.fail(true, 'an 18% grey card at the meter exposure measures about 49.9% display signal, not 38-42% (green)')
  const s = sunlit()
  // The EV100 that lands the 18% ground's luminance (E rho / pi under 100 000 lux) on the meter's mid grey, with the app's constant.
  const ev = evForAverageLuminance(GROUND_NITS)
  exposeAt(s, ev)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  const p = (await hook(page, 'cameraScreenPointAtWorld', { x: 0.2, y: 0, z: 1.5 }))!
  // The scene gives the ground the luminance the calculation assumed.
  const nits = (await hook(page, 'cameraLuminanceAt', p))!
  expect(Math.abs(nits / GROUND_NITS - 1)).toBeLessThan(0.02)
  expect(nits * cameraExposureScale(ev)).toBeCloseTo(0.18, 2)
  const shown = await canvasAt(page, p)
  test.info().annotations.push({ type: '18% grey card', description: `EV100 ${ev.toFixed(3)}, ${nits.toFixed(0)} nits, display ${shown}, signal ${signalOf(shown).toFixed(2)}%` })
  await setFalseColour(page, true)
  const coloured = await canvasAt(page, p)
  expect(near(coloured, bytes(band('green').rgb), 1), `signal ${signalOf(shown).toFixed(2)}%: ${coloured}`).toBe(true)
})

test('with depth of field, a blurred clipped highlight is marked red where the sensor clipped, though the blur took it under the ceiling', async ({ page }) => {
  // A chrome sphere far behind the focus: the sun's glint on it is clipped in the image, and spread by the blur.
  const s = dofScene({ x: 0, y: 1.2, z: 6 }, { x: 0, y: 1, z: -20 }, { focalLength: 85, fNumber: 1.4, focusDistance: 3 }, { x: 0, y: 6, z: 30 })
  s.prop('sphere', { x: 0, y: 1, z: -20 }, { x: 0.6, y: 0.6, z: 0.6 }, '#ffffff', 'chrome')
  exposeAt(s, 12)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  const g = (await viewRects(page)).gate!
  const button = page.getByRole('button', { name: 'Depth of field', exact: true })
  // Without depth of field: the brightest pixel is clipped (the glint).
  await activate(page, button)
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await settled(page)
  const centre = (await hook(page, 'cameraScreenPointAtWorld', { x: 0, y: 1, z: -20 }))!
  const box = { x: centre.x - 15, y: centre.y - 15, width: 30, height: 30 }
  const sharp = (await hook(page, 'cameraImageLuminance', box))!
  const peak = sharp.values.indexOf(Math.max(...sharp.values))
  expect(sharp.values[peak]).toBeGreaterThan(60000)
  const cols = Math.round(box.width * (await viewRects(page)).pixelRatio)
  const ratio = (await viewRects(page)).pixelRatio
  const glint = { x: Math.floor(box.x * ratio) / ratio + ((peak % cols) + 0.5) / ratio, y: Math.floor(box.y * ratio) / ratio + (Math.floor(peak / cols) + 0.5) / ratio }
  // With depth of field: the composite there is under the ceiling, yet false colour marks it red.
  await activate(page, button)
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await setFalseColour(page, true)
  const blurred = (await hook(page, 'cameraImageLuminance', { x: glint.x - 0.25, y: glint.y - 0.25, width: 0.5, height: 0.5 }))!
  expect(Math.max(...blurred.values)).toBeLessThan(60000)
  const px = (await hook(page, 'canvasPixels', { x: glint.x - 0.5 / ratio, y: glint.y - 0.5 / ratio, width: 1 / ratio, height: 1 / ratio }))!
  expect(near(px.data.slice(0, 3), bytes(band('red').rgb), 1), `${px.data.slice(0, 3)} at ${JSON.stringify(glint)} in ${JSON.stringify(g)}`).toBe(true)
})

test('metering and the linear reads are the same with false colour and guides on as off; the editor view is pixel for pixel the same', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
  // In the camera layout the legend fits under the gate on every project, so the gate (and the image) stay where they are.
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
  // The editor view (split) is the same render, value for value, with false colour on and off (read from the canvas's buffer: a page
  // screenshot at a fractional screen scale also shows how the compositor resamples the canvas, which a DOM legend appearing can change).
  await chooseLayout(page, 'Split view')
  await settled(page)
  const { editor } = await viewRects(page)
  const editorOn = (await hook(page, 'canvasPixels', editor!))!.data
  await setFalseColour(page, false)
  const editorOff = (await hook(page, 'canvasPixels', editor!))!.data
  expect(editorOff.length).toBeGreaterThan(1000)
  expect(editorOff.every((v, i) => v === editorOn[i])).toBe(true)
})

test('false colour renders nothing while idle, toggling it draws exactly one frame and toggling a guide none; no new program or memory per frame', async ({ page }) => {
  const s = sunlit()
  exposeAt(s, 15)
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const button = page.getByRole('button', { name: 'False colour', exact: true })
  const box = (await button.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  await setFalseColour(page, true)
  await setFalseColour(page, false)
  const programs = await hook(page, 'programs')
  const memory = await rendererMemory(page)
  const before = await frameCount(page)
  await activate(page, button)
  await expect(button).toHaveAttribute('aria-pressed', 'true')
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
  expect(await rendererMemory(page)).toEqual(memory)
})

// ---- Frame guides ----

const GUIDES = ['gate', '16:9', '1.85:1', '2.39:1', '4:3'] as const
const GUIDE_LABEL: Record<(typeof GUIDES)[number], string> = { gate: 'Whole gate', '16:9': '16:9', '1.85:1': '1.85:1', '2.39:1': '2.39:1', '4:3': '4:3' }

async function chooseGuide(page: Page, guide: (typeof GUIDES)[number]) {
  await activate(page, page.getByRole('treeitem', { name: 'Camera 1', exact: true }))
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

for (const combo of [
  { name: 'full frame with 2.39:1 (letterbox, top edge)', sensor: { width: 36, height: 24 }, guide: '2.39:1' as const, edge: 'top' as const },
  { name: 'a 16:9 sensor with 4:3 (pillarbox, left edge)', sensor: { width: 32, height: 18 }, guide: '4:3' as const, edge: 'left' as const },
]) {
  test(`a scene marker on the delivery frame's edge lands on the guide's edge in the picture: ${combo.name}`, async ({ page }) => {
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
    if (!(await open(page, s, 'Camera view'))) return test.skip(true, 'no linear pipeline')
    // The picture with the guide at the whole gate (nothing drawn over it near the marker), its bright pixels' centroid on the page.
    await chooseGuide(page, 'gate')
    await settled(page)
    const want = (await hook(page, 'cameraScreenPointAtWorld', at))!
    const px = await pagePixels(page, { x: want.x - 15, y: want.y - 15, width: 30, height: 30 })
    // Screenshot pixels per CSS px: the screen's pixel ratio (2.25 on the Android tablet, where the renderer's is held to 2).
    const ratio = px.width / 30
    let sx = 0
    let sy = 0
    let count = 0
    for (let j = 0; j < px.height; j++) {
      for (let i = 0; i < px.width; i++) {
        const k = (j * px.width + i) * 4
        // Bright pixels: the sunlit white square against the black of empty space (weighted, so its anti-aliased rim counts by its share).
        const w = Math.max(0, Math.max(px.data[k]!, px.data[k + 1]!, px.data[k + 2]!) - 20) / 235
        if (w > 0) {
          sx += w * i
          sy += w * j
          count += w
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
    test.info().annotations.push({ type: 'edge', description: `marker centroid ${measured.toFixed(2)}, guide edge ${edge.toFixed(2)} (CSS px), ${count} px` })
    expect(Math.abs(measured - edge)).toBeLessThanOrEqual(1.5)
  })
}

// ---- Context loss ----

test('a lost and restored context: both views come back with the same pixels (split, false colour, depth of field, a model and an HDRI), then idle, with no console errors', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/?e2e')
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await importModel(page, 'e2e/fixtures/cube.glb')
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true })).toBeVisible()
  await press(page, 'Lit')
  await press(page, 'Environment')
  await activate(page, page.getByRole('radio', { name: 'Overcast sky', exact: true }))
  await page.keyboard.press('Escape')
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { hasEnvironment: boolean } } }).__lightStudioE2E.sceneEnvironment().hasEnvironment), { timeout: 20_000 })
    .toBe(true)
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(/^Camera/)
  await deselect(page)
  await chooseLayout(page, 'Split view', 20_000)
  if (!(await linear(page))) return test.skip(true, 'no linear pipeline')
  await expect(page.getByRole('button', { name: 'Depth of field', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await setFalseColour(page, true)
  await settled(page)
  const { editor, gate } = await viewRects(page)
  const probes = (r: PageRect) => [[0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.3, 0.75], [0.7, 0.8]].map(([u, v]) => ({ x: r.x + u! * r.width, y: r.y + v! * r.height }))
  const points = [...probes(editor!), ...probes(gate!)]
  const read = () => Promise.all(points.map((p) => canvasAt(page, p)))
  const before = await read()
  expect(await hook(page, 'loseContext')).toBe(true)
  await expect(page.getByText('Graphics paused', { exact: true })).toBeVisible()
  await hook(page, 'restoreContext')
  await expect(page.getByText('Graphics paused', { exact: true })).toBeHidden()
  await settled(page)
  const after = await read()
  after.forEach((a, i) => expect(near(a, before[i]!, 2), `${i < 5 ? 'editor' : 'camera'} probe ${i % 5}: ${a} vs ${before[i]}`).toBe(true))
  // The page shows them too (not only a frame drawn on request): the camera view is not blank.
  const shownGate = await pagePixels(page, { x: gate!.x + gate!.width * 0.25, y: gate!.y + gate!.height * 0.25, width: 20, height: 20 })
  expect(shownGate.data.some((v, i) => i % 4 !== 3 && v > 0)).toBe(true)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  expect(errors).toEqual([])
})
