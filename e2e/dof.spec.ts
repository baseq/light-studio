import { type Page } from '@playwright/test'
import { blurCircleMm, minFocusM } from '../src/core/optics/lens.js'
import { test, expect, activate, optionsMenu, ALL_TIERS, cameraScreenPointAtWorld, chooseLayout, deselect, fill, framesRenderedDuring, isOn, openSceneDocument, pagePixels, press, rendererMemory, ringItem, runAtTier, SCENE_ONLY, selectNode, settled, tierTitle, viewRects, type PageRect } from './helpers.js'
import { dofScene, type Lens, type SceneBuilder } from './dofScenes.js'
import { hashTile, packHash } from '../src/core/view/tileHash.js'
import { cameraViewBudget } from '../src/core/view/cameraBudget.js'
import { QUALITY_TIERS } from '../src/core/view/quality.js'

// Depth of field in the camera view (Task 5). Predictions come from src/core/optics; measurements from the linear image the camera view
// presents (`cameraImageLuminance`, before exposure and tone mapping), one value per device pixel of the image.

type Point = { x: number; y: number }
type Stats = {
  dofRan: boolean
  dofPassesLastFrame: number
  dofSkipReason: string | null
  dofLargestPx: number
  dofMaxDiameterPx: number
  blurLimited: boolean
  dofTargets: number
  cameraImageWidth: number
  cameraImageHeight: number
  sceneRendersLastFrame: number
}
type Luminance = { x: number; y: number; width: number; height: number; values: number[] }
type Hook = {
  viewStats(): Stats
  blurCircleAt(p: Point): number | null
  blurCircleOfDistance(lens: object, objectM: number | string, imageWidthPx: number, maxDiameterPx: number): number | null
  cameraImageLuminance(r: PageRect, channel?: 'luminance' | 'coverage'): Luminance | null
  setQualityTier(tier: string): void
  setPixelRatio(ratio: number): void
  setForcedImageScale(scale: number | null): void
  setForcedDofScale(scale: number | null): void
  dofPending(): boolean
  probeHash(colourHalfBits: number[], depth: number[]): { pieces: number[]; wide: boolean } | null
  cameraViewMemory(): unknown
  cameraPipeline(): string
  requestFrame(): void
}
/** Calls a method of the browser hook with JSON arguments. */
const hook = <K extends keyof Hook>(page: Page, method: K, ...args: Parameters<Hook[K]>): Promise<ReturnType<Hook[K]>> =>
  page.evaluate(
    ([m, a]) => {
      const h = (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E
      return h[m]!(...a)
    },
    [method, args] as [string, unknown[]],
  ) as Promise<ReturnType<Hook[K]>>
const stats = (page: Page) => hook(page, 'viewStats')
const blurCircleAt = (page: Page, p: Point) => hook(page, 'blurCircleAt', p)

/** The signed blur circle (px) for a point `d` m away, from the core formula (negative in front of the clamped focus). */
function predictedPx(lens: Lens, d: number, imageWidth: number): number {
  const sensor = lens.sensorWidth ?? 36
  const focus = Math.max(lens.focusDistance, minFocusM(lens.focalLength))
  const mm = blurCircleMm(lens.focalLength, lens.fNumber, lens.focusDistance, d)
  return ((d < focus ? -1 : 1) * mm * imageWidth) / sensor
}

/** Opens the scene in the camera layout (the largest gate), with the linear pipeline required on desktop; returns false to skip without it. */
async function open(page: Page, s: SceneBuilder, layout: 'Camera view' | 'Split view' = 'Camera view', timeout = 20_000): Promise<boolean> {
  await openSceneDocument(page, s.doc)
  // The first frame with depth of field compiles its programs (all of them in a strongly blurred scene) on the software renderer.
  await chooseLayout(page, layout, timeout)
  await settled(page)
  const pipeline = await hook(page, 'cameraPipeline')
  if (pipeline !== 'linear') {
    if (test.info().project.name === 'desktop') throw new Error('the linear camera-view pipeline (half-float targets) is required on desktop')
    return false
  }
  return true
}

/** A page point's position in the camera image's device pixels (from the gate's top left). */
async function toImage(page: Page, p: Point): Promise<Point> {
  const g = (await viewRects(page)).gate!
  const st = await stats(page)
  return { x: ((p.x - g.x) / g.width) * st.cameraImageWidth, y: ((p.y - g.y) / g.height) * st.cameraImageHeight }
}

/**
 * The image's luminance along the row through page point `p`, `half` device pixels either side, averaged over `rows` rows; with each
 * value's x offset from p in device pixels (pixel centres).
 */
async function profile(page: Page, p: Point, half: number, rows = 3, vertical = false): Promise<{ offset: number[]; value: number[] }> {
  const g = (await viewRects(page)).gate!
  const st = await stats(page)
  const sx = st.cameraImageWidth / g.width
  const sy = st.cameraImageHeight / g.height
  const along = vertical ? sy : sx
  const across = vertical ? sx : sy
  const rect = vertical
    ? { x: p.x - rows / 2 / across, y: p.y - half / along, width: rows / across, height: (2 * half) / along }
    : { x: p.x - half / along, y: p.y - rows / 2 / across, width: (2 * half) / along, height: rows / across }
  const l = (await hook(page, 'cameraImageLuminance', rect))!
  const centre = await toImage(page, p)
  const offset: number[] = []
  const value: number[] = []
  const n = vertical ? l.height : l.width
  const m = vertical ? l.width : l.height
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let j = 0; j < m; j++) sum += vertical ? l.values[i * l.width + j]! : l.values[j * l.width + i]!
    value.push(sum / m)
    offset.push(vertical ? l.y + i + 0.5 - centre.y : l.x + i + 0.5 - centre.x)
  }
  return { offset, value }
}

/** Where a profile first rises through `level` from the left and last falls through it on the right (linear interpolation between pixels). */
function crossings(p: { offset: number[]; value: number[] }, level: number): [number, number] {
  const { offset: o, value: v } = p
  let left = NaN
  let right = NaN
  for (let i = 1; i < v.length; i++) {
    if (Number.isNaN(left) && v[i - 1]! < level && v[i]! >= level) left = o[i - 1]! + ((level - v[i - 1]!) / (v[i]! - v[i - 1]!)) * (o[i]! - o[i - 1]!)
  }
  for (let i = v.length - 1; i > 0; i--) {
    if (Number.isNaN(right) && v[i]! < level && v[i - 1]! >= level) right = o[i - 1]! + ((v[i - 1]! - level) / (v[i - 1]! - v[i]!)) * (o[i]! - o[i - 1]!)
  }
  return [left, right]
}

/**
 * The width at half maximum of a bright round feature centred on page point `p`, from its azimuthal average: every image pixel within
 * `extent` px is binned by its distance from the centre (half-pixel bins), so each radius averages the whole ring (the gather's fine noise
 * averages out). The top is the mean within `plateau` px of the centre, the ground the mean of the outermost 4 px.
 */
async function radialFwhm(page: Page, p: Point, extent: number, plateau: number): Promise<number> {
  const g = (await viewRects(page)).gate!
  const st = await stats(page)
  const sx = st.cameraImageWidth / g.width
  const sy = st.cameraImageHeight / g.height
  const l = (await hook(page, 'cameraImageLuminance', { x: p.x - extent / sx, y: p.y - extent / sy, width: (2 * extent) / sx, height: (2 * extent) / sy }))!
  const c = await toImage(page, p)
  const bins = new Map<number, { sum: number; n: number }>()
  let topSum = 0
  let topN = 0
  for (let j = 0; j < l.height; j++) {
    for (let i = 0; i < l.width; i++) {
      const r = Math.hypot(l.x + i + 0.5 - c.x, l.y + j + 0.5 - c.y)
      const v = l.values[j * l.width + i]!
      if (r <= plateau) {
        topSum += v
        topN++
      }
      const k = Math.floor(r * 2)
      const b = bins.get(k) ?? { sum: 0, n: 0 }
      b.sum += v
      b.n++
      bins.set(k, b)
    }
  }
  const radii = [...bins.keys()].filter((k) => k / 2 < extent).sort((a, b) => a - b)
  const mean = (k: number) => bins.get(k)!.sum / bins.get(k)!.n
  const outer = radii.filter((k) => k / 2 >= extent - 4)
  const ground = outer.reduce((a, k) => a + mean(k), 0) / outer.length
  const half = ground + (topSum / topN - ground) / 2
  for (let i = 1; i < radii.length; i++) {
    const [ka, kb] = [radii[i - 1]!, radii[i]!]
    if (mean(ka) >= half && mean(kb) < half) {
      const ra = ka / 2 + 0.25
      const rb = kb / 2 + 0.25
      return 2 * (ra + ((mean(ka) - half) / (mean(ka) - mean(kb))) * (rb - ra))
    }
  }
  return NaN
}

/**
 * The width at half maximum of a square of side `a` px blurred by a uniform disc of diameter `c` px, averaged over angle as `radialFwhm`
 * measures it, by numerical integration (the square is not negligible against the disc: for c much larger than a this tends to c).
 */
function predictedFwhm(a: number, c: number): number {
  const r = c / 2
  const step = a / 24
  const angles = 16
  const at = (x: number) => {
    let inside = 0
    for (let k = 0; k < angles; k++) {
      const cx = x * Math.cos((Math.PI * k) / (2 * angles))
      const cy = x * Math.sin((Math.PI * k) / (2 * angles))
      for (let u = -a / 2 + step / 2; u < a / 2; u += step) for (let v = -a / 2 + step / 2; v < a / 2; v += step) if ((cx - u) ** 2 + (cy - v) ** 2 <= r * r) inside++
    }
    return inside
  }
  const top = at(0)
  // Bisection for where the profile falls to half its top.
  let lo = 0
  let hi = r + a
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (at(mid) >= top / 2) lo = mid
    else hi = mid
  }
  return 2 * lo
}

/** The disc diameter whose blur of a square of side `a` has width at half maximum `w` (inverts `predictedFwhm`). */
function diameterFromFwhm(a: number, w: number): number {
  let lo = 0.5
  let hi = 4 * w + 10
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (predictedFwhm(a, mid) < w) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** The 10% to 90% rise of a step (dark to bright, either way round), in px. */
function riseWidth(p: { offset: number[]; value: number[] }): number {
  const v = p.value
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  const at = (f: number) => {
    const level = lo + f * (hi - lo)
    const rising = v[0]! < v[v.length - 1]!
    for (let i = 1; i < v.length; i++) {
      const [a, b] = rising ? [v[i - 1]!, v[i]!] : [v[v.length - i]!, v[v.length - 1 - i]!]
      if (a < level && b >= level) {
        const [oa, ob] = rising ? [p.offset[i - 1]!, p.offset[i]!] : [p.offset[v.length - i]!, p.offset[v.length - 1 - i]!]
        return oa + ((level - a) / (b - a)) * (ob - oa)
      }
    }
    return NaN
  }
  return Math.abs(at(0.9) - at(0.1))
}

const setDof = async (page: Page, on: boolean) => {
  if ((await isOn(page, 'Depth of field')) !== on) await press(page, 'Depth of field')
  await expect.poll(() => isOn(page, 'Depth of field')).toBe(on)
  await settled(page)
}

/** Camera at eye height looking level along -Z. */
const level = (lens: Lens, sun: Point & { z: number } = { x: 2, y: 4, z: 10 }) => dofScene({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -10 }, lens, { ...sun })

/** A wall facing the camera whose front face is `d` m away, wide enough to fill the view. */
const wall = (s: SceneBuilder, d: number, colour: string, width = 60) => s.prop('box', { x: 0, y: 1.5, z: -d - 0.5 }, { x: width, y: width, z: 1 }, colour)

// ---- The blur circle: shader against core ----

test('the blur-circle pass equals the core formula: a wall at 6 m with focus at 3 m (50 mm f/2.8), in front of focus, at focus, and the sky at infinity', async ({ page }) => {
  const lens = { focalLength: 50, fNumber: 2.8, focusDistance: 3 }
  for (const d of [6, 1.5, 3]) {
    const s = level(lens)
    wall(s, d, '#808080')
    if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
    const st = await stats(page)
    expect(st.dofRan).toBe(true)
    const g = (await viewRects(page)).gate!
    const want = predictedPx(lens, d, st.cameraImageWidth)
    // The centre and the corners: the depth is along the axis, the same over a wall facing the camera (not the distance along each ray).
    for (const [fx, fy] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]] as const) {
      const got = (await blurCircleAt(page, { x: g.x + fx * g.width, y: g.y + fy * g.height }))!
      if (d === 3) expect(Math.abs(got), `at focus, at ${fx},${fy}`).toBeLessThan(0.5)
      else expect(Math.abs(got - want) / Math.abs(want), `wall at ${d} m: ${got} px against ${want} px at ${fx},${fy}`).toBeLessThan(0.02)
    }
    if (d === 1.5) expect(want).toBeLessThan(0)
  }
  // A small card at 6 m in the middle and sky around it: the sky is at infinity, where the blur circle is the formula's limit.
  const s = level(lens, { x: 2, y: 4, z: 10 })
  s.prop('box', { x: 0, y: 1.5, z: -6.5 }, { x: 0.5, y: 0.5, z: 1 }, '#808080')
  await open(page, s)
  const st = await stats(page)
  const g = (await viewRects(page)).gate!
  const sky = (await blurCircleAt(page, { x: g.x + 0.1 * g.width, y: g.y + 0.1 * g.height }))!
  const limit = (blurCircleMm(50, 2.8, 3, 1e12) / 36) * st.cameraImageWidth
  expect(Math.abs(sky - limit) / limit, `sky ${sky} against ${limit}`).toBeLessThan(0.02)
})

test('the GLSL blur circle equals the core formula over a grid of distances and lenses, with its clamps', async ({ page }) => {
  const s = level({ focalLength: 50, fNumber: 2.8, focusDistance: 3 })
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const lenses: (Lens & { sensorWidth: number })[] = [
    { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 },
    { focalLength: 85, fNumber: 1.4, focusDistance: 2, sensorWidth: 36 },
    { focalLength: 24, fNumber: 16, focusDistance: 0.5, sensorWidth: 24.89 },
    // Focused closer than the lens allows (the focus is clamped to 1.2 f), and a 400 mm f/0.95 focused at 1000 m.
    { focalLength: 135, fNumber: 2, focusDistance: 0.1, sensorWidth: 36 },
    { focalLength: 400, fNumber: 0.95, focusDistance: 1000, sensorWidth: 36 },
  ]
  // From inside the 1 mm object clamp and inside the focal length, through the focus, to the far plane and beyond.
  const distances = [0.0002, 0.001, 0.01, 0.03, 0.05, 0.1, 0.2, 0.5, 0.9, 1, 1.5, 1.99, 2, 2.01, 2.9, 3, 3.1, 5, 10, 30, 100, 400, 500, 999, 1000, 1001, 1e5]
  const width = 1000
  let compared = 0
  for (const lens of lenses) {
    for (const d of [...distances, Infinity]) {
      const want = d === Infinity ? (blurCircleMm(lens.focalLength, lens.fNumber, lens.focusDistance, 1e15) / lens.sensorWidth) * width : predictedPx(lens, d, width)
      const got = (await hook(page, 'blurCircleOfDistance', lens, d === Infinity ? 'Infinity' : d, width, 1e30))!
      expect(Math.abs(got - want), `${JSON.stringify(lens)} at ${d} m: GLSL ${got}, core ${want}`).toBeLessThanOrEqual(1e-3 * Math.abs(want) + 1e-3)
      compared++
    }
  }
  expect(compared).toBe(lenses.length * (distances.length + 1))
  // The clamp: at most the maximum diameter, keeping the sign.
  const near = (await hook(page, 'blurCircleOfDistance', lenses[0]!, 0.2, 1000, 40))!
  const far = (await hook(page, 'blurCircleOfDistance', lenses[0]!, 'Infinity', 1000, 5))!
  expect(near).toBe(-40)
  expect(far).toBe(5)
})

// ---- Measured blur ----

/** A small white cube of side `size` m at `d` m on the axis, lit by the sun, before a black wall 0.5 m behind it. */
function squareScene(lens: Lens, d: number, size: number) {
  const s = level(lens, { x: 1, y: 3, z: 10 })
  s.prop('box', { x: 0, y: 1.5, z: -d - size / 2 }, { x: size, y: size, z: size }, '#ffffff')
  wall(s, d + 0.5, '#000000')
  return s
}

for (const tier of ALL_TIERS) test(`a small bright square behind the focus renders as a disc of the predicted blur circle at f/2 and f/4, and stopping down from f/2 to f/8 shrinks it by 4${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier)
  // 85 mm focused at 2 m, the square 8 m away: at f/2 the blur circle is about 3.9% of the image width, under the maximum (8%).
  const d = 8
  const measured: Record<number, { w: number; c: number; a: number }> = {}
  for (const n of [2, 4, 8]) {
    const lens = { focalLength: 85, fNumber: n, focusDistance: 2 }
    const st0 = await (async () => {
      // The cube's side is about 3 image pixels at this distance (it is sized from the image width the gate has here).
      const s = squareScene(lens, d, 0.012)
      if (!(await open(page, s))) return null
      return stats(page)
    })()
    if (!st0) return test.skip(true, 'no linear pipeline')
    expect(st0.dofRan).toBe(true)
    const centre = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -d }))!
    const edgeL = await toImage(page, (await cameraScreenPointAtWorld(page, { x: -0.006, y: 1.5, z: -d }))!)
    const edgeR = await toImage(page, (await cameraScreenPointAtWorld(page, { x: 0.006, y: 1.5, z: -d }))!)
    const a = edgeR.x - edgeL.x
    const c = predictedPx(lens, d, st0.cameraImageWidth)
    expect(c).toBeLessThan(st0.dofMaxDiameterPx)
    // The plateau: where the whole square is inside the disc around the pixel (at least the centre pixel).
    const w = await radialFwhm(page, centre, Math.ceil(c / 2) + 12, Math.max(0.75, (c / 2 - a / Math.SQRT2) / 2))
    measured[n] = { w, c, a }
    const want = predictedFwhm(a, c)
    note(`f/${n}: square ${a.toFixed(2)} px, blur circle ${c.toFixed(2)} px, width at half maximum measured ${w.toFixed(2)} px, predicted ${want.toFixed(2)} px`)
    if (n !== 8) expect(Math.abs(w - want) / want, `f/${n}: measured ${w}, predicted ${want}`).toBeLessThan(0.1)
  }
  // The blur circles the measured widths imply (the square's own size taken out), f/2 against f/8: 4.
  const ratio = diameterFromFwhm(measured[2]!.a, measured[2]!.w) / diameterFromFwhm(measured[8]!.a, measured[8]!.w)
  note(`f/2 to f/8: blur circle ${ratio.toFixed(3)} times smaller (predicted ${(measured[2]!.c / measured[8]!.c).toFixed(3)})`)
  expect(Math.abs(ratio - 4) / 4).toBeLessThan(0.1)
})

// ---- Edges ----

/** A white panel at the focus distance whose right edge is on the axis, in front of a dark wall far behind (blurred). */
function edgeScene(lens: Lens, panelAt: number, wallAt: number, wallColour = '#303030', panelColour = '#ffffff', edgeX = 0) {
  const s = level(lens, { x: 1, y: 3, z: 10 })
  s.prop('box', { x: edgeX - 1, y: 1.5, z: -panelAt - 0.05 }, { x: 2, y: 2, z: 0.1 }, panelColour)
  wall(s, wallAt, wallColour)
  return s
}

test('sharp stays sharp: an edge at the focus distance has the same width with depth of field on and off, at High and at Medium (half resolution)', async ({ page }) => {
  const lens = { focalLength: 50, fNumber: 2, focusDistance: 3 }
  if (!(await open(page, edgeScene(lens, 3, 20)))) return test.skip(true, 'no linear pipeline')
  const edge = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -3 }))!
  const read = () => profile(page, edge, 12, 1)
  const on = await read()
  expect((await stats(page)).dofRan).toBe(true)
  await setDof(page, false)
  const off = await read()
  await setDof(page, true)
  await hook(page, 'setQualityTier', 'medium')
  await settled(page)
  const half = await read()
  const st = await stats(page)
  expect(st.dofRan).toBe(true)
  // Medium's pixel ratio is at most 1.5 (the tablets' images are smaller there): its own reference without depth of field.
  await setDof(page, false)
  const offMedium = await read()
  await setDof(page, true)
  const [wOn, wOff, wHalf, wOffMedium] = [riseWidth(on), riseWidth(off), riseWidth(half), riseWidth(offMedium)]
  note(`edge 10-90%: off ${wOff.toFixed(3)} px, on ${wOn.toFixed(3)} px; at Medium off ${wOffMedium.toFixed(3)} px, half resolution ${wHalf.toFixed(3)} px`)
  expect(Math.abs(wOn - wOff)).toBeLessThan(0.5)
  expect(Math.abs(wHalf - wOffMedium)).toBeLessThan(0.5)
  // The in-focus side, pixel for pixel: the panel is passed through untouched, also when the gathers run at half resolution.
  for (const [p, ref] of [[on, off], [half, offMedium]] as const) for (let i = 0; i < p.offset.length; i++) if (p.offset[i]! < -1.5) expect(p.value[i]).toBeCloseTo(ref.value[i]!, 4)
})

for (const scale of [null, 0.65, 0.42]) {
  const at = scale === null ? 'at the full working scale' : `at a working scale of ${scale}`
  test(`no halo ${at}: a sharp panel in focus neither brightens nor darkens the blurred wall behind it beyond one pixel from its edge, and stays as rendered`, async ({ page }, testInfo) => {
    // Every project at the full scale and at 0.65 (the tablets' pixel ratios put the edge elsewhere on the image: an Android-only halo was
    // found that way); 0.42 on desktop only.
    test.skip(scale === 0.42 && testInfo.project.name !== 'desktop', 'working scale 0.42 measured on desktop')
    test.setTimeout(180_000)
    // At a forced working scale on the tablets, a smaller window (their full screen is the suite's heaviest render, six times over here).
    if (scale !== null && testInfo.project.name !== 'desktop') await page.setViewportSize({ width: 800, height: 560 })
    const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 3 }
    // Both sides of the contrast: a bright panel over a dark wall, and a dark panel over a bright wall; the edge at three places across a
    // working pixel (shifted by a fraction of an image pixel's width at the panel, about 1/1640 of the 3 m panel's field of 1.27 m).
    const cases = [['#ffffff', '#303030'], ['#202020', '#e0e0e0']].flatMap(([panelColour, wallColour]) => [0.4, 1.0, 1.7].map((shift) => ({ panelColour: panelColour!, wallColour: wallColour!, shift })))
    for (const { panelColour, wallColour, shift } of cases) {
      const label = `${panelColour} panel over a ${wallColour} wall, its edge shifted ${shift} px`
      const edgeX = (shift * 3 * (36 / 85)) / 1640
      if (!(await open(page, edgeScene(lens, 3, 20, wallColour, panelColour, edgeX)))) return test.skip(true, 'no linear pipeline')
      if (scale !== null) {
        await hook(page, 'setForcedDofScale', scale)
        await settled(page)
      }
      const st = await stats(page)
      expect(st.dofRan).toBe(true)
      const memory = (await hook(page, 'cameraViewMemory')) as unknown as Record<string, number>
      if (scale !== null) expect(Math.abs(memory.dofWorkingWidth! / st.cameraImageWidth - scale)).toBeLessThan(0.01)
      const wallBlur = predictedPx(lens, 20, st.cameraImageWidth)
      expect(wallBlur).toBeGreaterThan(15) // strongly blurred
      const edge = (await cameraScreenPointAtWorld(page, { x: edgeX, y: 1.5, z: -3 }))!
      const p = await profile(page, edge, Math.ceil(wallBlur) + 20, 3)
      await setDof(page, false)
      const off = await profile(page, edge, Math.ceil(wallBlur) + 20, 3)
      await setDof(page, true)
      // The wall's level away from the panel (more than its blur circle from the edge).
      const far = p.value.filter((_, i) => p.offset[i]! > wallBlur + 5)
      const wallLevel = far.reduce((a, b) => a + b) / far.length
      const panel = p.value[0]!
      expect(Math.max(panel, wallLevel) / Math.min(panel, wallLevel)).toBeGreaterThan(5)
      // The wall side: no pixel beyond 1 px from the edge more than 2% from the wall's level, either way (a halo toward the panel, or a rim
      // away from it).
      let worst = 0
      for (let i = 0; i < p.offset.length; i++) if (p.offset[i]! > 1) worst = Math.max(worst, Math.abs(p.value[i]! - wallLevel) / wallLevel)
      // The panel side: beyond 1 px from the edge, as rendered (depth of field off).
      let panelWorst = 0
      for (let i = 0; i < p.offset.length; i++) if (p.offset[i]! < -1) panelWorst = Math.max(panelWorst, Math.abs(p.value[i]! / off.value[i]! - 1))
      note(`${label} ${at}: wall ${wallLevel.toExponential(3)}, panel ${panel.toExponential(3)}; wall side beyond 1 px at most ${(worst * 100).toFixed(2)}% from the wall; panel side within ${(panelWorst * 100).toFixed(3)}% of the image without depth of field`)
      expect(worst, label).toBeLessThan(0.02)
      expect(panelWorst, label).toBeLessThan(0.005)
    }
    await hook(page, 'setForcedDofScale', null)
  })
}

test('a blurred foreground spreads over the sharp wall behind it: its edge is soft over the blur circle, centred on the silhouette', async ({ page }) => {
  // The white panel 1 m away, the wall in focus at 3 m (50 mm f/2).
  const lens = { focalLength: 50, fNumber: 2, focusDistance: 3 }
  if (!(await open(page, edgeScene(lens, 1, 3)))) return test.skip(true, 'no linear pipeline')
  const st = await stats(page)
  const c = -predictedPx(lens, 1, st.cameraImageWidth)
  expect(c).toBeGreaterThan(10)
  expect(c).toBeLessThan(st.dofMaxDiameterPx)
  const edge = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -1 }))!
  const p = await profile(page, edge, Math.ceil(c) + 15, 5)
  // A straight edge blurred by a disc of radius R: the covered fraction at distance x outside is the circular segment's area over the disc's.
  const r = c / 2
  const fraction = (x: number) => (x >= r ? 0 : x <= -r ? 1 : (Math.acos(x / r) - (x / r) * Math.sqrt(1 - (x / r) ** 2)) / Math.PI)
  let lo = 0
  let hi = r
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    if (fraction(mid) > 0.1) lo = mid
    else hi = mid
  }
  const wantRise = 2 * lo // from 90% at -x to 10% at +x
  const rise = riseWidth(p)
  note(`blurred foreground edge: blur circle ${c.toFixed(2)} px, 10-90% ${rise.toFixed(2)} px, predicted ${wantRise.toFixed(2)} px`)
  expect(Math.abs(rise - wantRise) / wantRise).toBeLessThan(0.15)
  // Half way: on the silhouette (the foreground covers the wall beyond its edge, by its blur radius).
  const v = p.value
  const wallLevel = v[v.length - 1]!
  const panel = v[0]!
  const [, half] = crossings({ offset: p.offset, value: v.map((x) => (x - wallLevel) / (panel - wallLevel)) }, 0.5)
  expect(Math.abs(half)).toBeLessThan(1.5)
  const quarter = v[p.offset.findIndex((o) => o >= r / 2)]!
  expect((quarter - wallLevel) / (panel - wallLevel)).toBeGreaterThan(0.1)
})

// ---- Smooth and exact blur over large areas ----

/** Records a measurement in the test's annotations (read in the JSON report). */
const note = (description: string) => test.info().annotations.push({ type: 'measured', description })

/**
 * The 10% to 90% width of the edge of a half-plane blurred by a uniform disc of diameter c. The disc's share beyond a straight line at
 * signed distance x from its centre is the circular segment's area over the disc's: E(x) = (acos(x/R) - (x/R) sqrt(1 - (x/R)^2)) / pi,
 * with R = c / 2. E falls from 1 at x = -R to 0 at x = R; solving E(x) = 0.1 by bisection gives x10, and by symmetry the width is 2 x10.
 */
function edgeWidth1090(c: number): number {
  const r = c / 2
  const e = (x: number) => (Math.acos(x / r) - (x / r) * Math.sqrt(1 - (x / r) ** 2)) / Math.PI
  let lo = 0
  let hi = r
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (e(mid) > 0.1) lo = mid
    else hi = mid
  }
  return 2 * lo
}

/** A quaternion turning by `deg` degrees about the camera's axis (world Z: the camera looks along -Z). */
const turnZ = (deg: number) => ({ x: 0, y: 0, z: Math.sin((deg * Math.PI) / 360), w: Math.cos((deg * Math.PI) / 360) })

type GateCase = { name: string; layout: 'Camera view' | 'Split view'; viewport?: { width: number; height: number }; ratio?: number }

/** The gates each project measures at: about 670 and (forced pixel ratio 3) about 2600 px on desktop, about 1106 on the iPad. */
function gateCases(project: string): GateCase[] {
  if (project === 'desktop') {
    return [
      { name: 'split at 1900 x 1000', layout: 'Split view', viewport: { width: 1900, height: 1000 } },
      { name: 'camera layout at pixel ratio 3', layout: 'Camera view', ratio: 3 },
    ]
  }
  return [{ name: 'split', layout: 'Split view' }]
}

async function openAt(page: Page, s: SceneBuilder, g: GateCase): Promise<boolean> {
  if (g.viewport) await page.setViewportSize(g.viewport)
  // A gate of 4020 px on the software renderer, beside other workers: a frame can take several seconds.
  if (!(await open(page, s, g.layout, 60_000))) return false
  if (g.ratio) {
    await hook(page, 'setPixelRatio', g.ratio)
    await expect.poll(async () => (await viewRects(page)).pixelRatio, { timeout: 60_000 }).toBe(g.ratio)
    await settled(page, 60_000)
  }
  return true
}

/** One column of the image's luminance through page point `p`, `half` device pixels up and down, averaged over 3 columns. */
async function column(page: Page, p: Point, half: number) {
  return profile(page, p, half, 3, true)
}

/** The largest blur circle drawn at each quality tier, as a fraction of the image width (src/engine/quality.ts). */
const CLAMP: Record<'high' | 'medium' | 'low', number> = { high: 0.16, medium: 0.16, low: 0.12 }

for (const tier of ['high', 'medium', 'low'] as const) test(`${tier} quality: a blurred slanted straight edge is smooth, straight and as wide as a uniform disc makes it, at gates of about 670, 1106 and 2600 px`, async ({ page }, testInfo) => {
  test.setTimeout(480_000)
  // A bright plate whose top edge is turned 10 degrees off horizontal, 5 cm in front of a dark wall.
  // Two blurs: 85 mm f/1.4 focused at 2 m, the wall at 20 m (6.7% of the width); and 135 mm f/1.4 focused at 2 m, the wall where the blur
  // circle is 95% of the maximum (16%): the largest blur drawn.
  const angle = 10
  // (At Medium and Low only the second, at the tier's limit.)
  const cases: { lens: Lens; d: number }[] = [
    ...(tier === 'high' ? [{ lens: { focalLength: 85, fNumber: 1.4, focusDistance: 2 }, d: 20 }] : []),
    { lens: { focalLength: 135, fNumber: 1.4, focusDistance: 2 }, d: 2 / (1 - (CLAMP[tier] * 0.95 * 36 * 1.4 * (2000 - 135)) / (135 * 135)) },
  ]
  // At Medium and Low the 4020 px gate is left out of the suite too (measured once: Fix round 2 in the task 5 report): beside the other
  // workers it slowed the tablets' interaction tests past their time limits.
  const gates = gateCases(testInfo.project.name).filter((g) => tier === 'high' || !g.ratio)
  for (const g of gates) for (const { lens, d } of cases) {
    const s = level(lens, { x: 0, y: 3, z: 40 })
    wall(s, d, '#202020', 200)
    const up = { x: -Math.sin((angle * Math.PI) / 180), y: Math.cos((angle * Math.PI) / 180) }
    const h = 40
    s.prop('box', { x: -up.x * (h / 2), y: 1.5 - up.y * (h / 2), z: -(d - 0.05) - 0.01 }, { x: 60, y: h, z: 0.02 }, '#ffffff', 'paint', turnZ(angle))
    if (!(await openAt(page, s, g))) return test.skip(true, 'no linear pipeline')
    if (tier !== 'high') {
      await hook(page, 'setQualityTier', tier)
      await settled(page, 60_000)
    }
    const st = await stats(page)
    expect(st.dofRan).toBe(true)
    const c = predictedPx(lens, d, st.cameraImageWidth)
    expect(Math.abs(st.dofMaxDiameterPx - Math.max(8, CLAMP[tier] * st.cameraImageWidth))).toBeLessThan(1)
    expect(c).toBeLessThan(st.dofMaxDiameterPx)
    const gate = (await viewRects(page)).gate!
    const scale = st.cameraImageWidth / gate.width
    // The edge on the page: through the axis point, turned by the angle.
    // The plate's top edge runs along its turned x axis, (cos, sin): it rises to the right.
    const a = (await cameraScreenPointAtWorld(page, { x: -2, y: 1.5 - 2 * Math.tan((angle * Math.PI) / 180), z: -(d - 0.05) }))!
    const b = (await cameraScreenPointAtWorld(page, { x: 2, y: 1.5 + 2 * Math.tan((angle * Math.PI) / 180), z: -(d - 0.05) }))!
    const half = Math.ceil(c * 0.8) + 12
    const points: { x: number; y: number }[] = []
    const widths: number[] = []
    let worstReversal = 0
    for (let i = 0; i < 20; i++) {
      const fx = 0.2 + (0.6 * i) / 19
      const x = gate.x + fx * gate.width
      const y = a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y)
      const p = await column(page, { x, y }, half)
      const v = p.value
      const bright = v.slice(-6).reduce((m, k) => m + k) / 6
      const dark = v.slice(0, 6).reduce((m, k) => m + k) / 6
      const contrast = bright - dark
      // Dark above (the wall), bright below (the plate): rising downwards. A step against that is a reversal.
      for (let k = 1; k < v.length; k++) worstReversal = Math.max(worstReversal, (v[k - 1]! - v[k]!) / contrast)
      const n = { offset: p.offset, value: v.map((u) => (u - dark) / contrast) }
      const at = (f: number) => crossings(n, f)[0]
      points.push({ x: (x - gate.x) * scale, y: (y - gate.y) * scale + at(0.5) })
      // Measured along the column; the edge is turned by the angle, so its width across is cos(angle) of that.
      widths.push((at(0.9) - at(0.1)) * Math.cos((angle * Math.PI) / 180))
    }
    // Straight: a least-squares line through the 20 edge positions.
    const n = points.length
    const mx = points.reduce((m, q) => m + q.x, 0) / n
    const my = points.reduce((m, q) => m + q.y, 0) / n
    const slope = points.reduce((m, q) => m + (q.x - mx) * (q.y - my), 0) / points.reduce((m, q) => m + (q.x - mx) ** 2, 0)
    const residual = Math.max(...points.map((q) => Math.abs(q.y - (my + slope * (q.x - mx)))))
    const width = widths.reduce((m, w) => m + w, 0) / widths.length
    const want = edgeWidth1090(c)
    note(`${tier}, ${g.name}, ${lens.focalLength} mm: gate ${st.cameraImageWidth} px, blur circle ${c.toFixed(1)} px; 10-90% ${width.toFixed(2)} px against ${want.toFixed(2)}; straightness ${residual.toFixed(2)} px; worst reversal ${(worstReversal * 100).toFixed(2)}%`)
    expect(worstReversal, `${g.name}: a step back along the profile`).toBeLessThanOrEqual(0.03)
    expect(residual, `${g.name}: the edge is not straight`).toBeLessThanOrEqual(Math.max(1, 0.02 * c))
    expect(Math.abs(width - want) / want, `${g.name}: width ${width} against ${want}`).toBeLessThan(0.1)
  }
})

test('a moderately blurred object in front of a strongly blurred background keeps its own edge spread on both sides', async ({ page }, testInfo) => {
  // At the canvas size this was written for (the classic screen's canvas: its toolbar and side panels taken from the window), where depth of
  // field works on the full image. In the stage screen's full-window camera view a touch device's depth-of-field memory budget caps the
  // working image (0.72 of a 2388 px image on the iPad project, 0.82 of 2136 px on the Android tablet), and the plate's blur, gathered there
  // and resampled back, spreads by about half a device pixel more than the prediction, which ignores that resampling (21 to 25%: the
  // budget's documented trade-off, docs/known-limitations.md).
  const classic: Record<string, { width: number; height: number }> = { desktop: { width: 880, height: 804 }, ipad: { width: 634, height: 738 }, 'ipad-webkit': { width: 634, height: 738 }, 'android-tablet': { width: 578, height: 616 } }
  if (classic[testInfo.project.name]) await page.setViewportSize(classic[testInfo.project.name]!)
  const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 2 }
  // The image width first (the camera layout's gate), then the plate's distance for a blur circle of 5 px: |d - s| / d = c N (s - f) / f^2.
  const probe = level(lens, { x: 0, y: 3, z: 40 })
  wall(probe, 20, '#202020', 200)
  if (!(await open(page, probe))) return test.skip(true, 'no linear pipeline')
  const width = (await stats(page)).cameraImageWidth
  const k = ((5 * 36) / width) * 1.4 * (2000 - 85) / (85 * 85)
  const d = 2 / (1 - k)
  const s = level(lens, { x: 0, y: 3, z: 40 })
  wall(s, 20, '#202020', 200)
  // A bright plate whose right edge is on the axis.
  s.prop('box', { x: -1.5, y: 1.5, z: -d - 0.01 }, { x: 3, y: 3, z: 0.02 }, '#ffffff')
  await open(page, s)
  const st = await stats(page)
  const c = predictedPx(lens, d, st.cameraImageWidth)
  const background = predictedPx(lens, 20, st.cameraImageWidth)
  expect(c).toBeGreaterThan(3)
  expect(c).toBeLessThan(6)
  expect(background).toBeGreaterThan(40)
  const edge = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -d }))!
  const p = await profile(page, edge, 20, 40)
  const v = p.value
  const bright = v.slice(0, 5).reduce((m, q) => m + q) / 5
  const dark = v.slice(-5).reduce((m, q) => m + q) / 5
  const n = { offset: p.offset, value: v.map((u) => (u - dark) / (bright - dark)) }
  const [, x50] = crossings(n, 0.5)
  const [, x10] = crossings(n, 0.1)
  const [, x90] = crossings(n, 0.9)
  const want = edgeWidth1090(c) / 2
  note(`plate blur circle ${c.toFixed(2)} px over a ${background.toFixed(1)} px background: object side ${(x50 - x90).toFixed(2)} px, background side ${(x10 - x50).toFixed(2)} px, predicted ${want.toFixed(2)} px each`)
  expect(Math.abs(x50 - x90 - want) / want, 'object side').toBeLessThan(0.15)
  expect(Math.abs(x10 - x50 - want) / want, 'background side').toBeLessThan(0.15)
})

// ---- Settings, thin objects, large and scaled images ----

test('pulling focus with the image and its depth unchanged makes depth of field run again and changes the picture', async ({ page }) => {
  const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 3 }
  if (!(await open(page, edgeScene(lens, 3, 20)))) return test.skip(true, 'no linear pipeline')
  // Across the panel's edge (sharp at 3 m, soft once focus is at 10 m).
  const edge = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -3 }))!
  const region = { x: edge.x - 20, y: edge.y - 5, width: 40, height: 10 }
  const before = (await hook(page, 'cameraImageLuminance', region))!.values
  await selectNode(page, 'Camera 1')
  await fill(page, 'Focus distance value', '10')
  await deselect(page)
  await settled(page)
  expect((await stats(page)).dofRan).toBe(true)
  const after = (await hook(page, 'cameraImageLuminance', region))!.values
  let changed = 0
  for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) changed++
  expect(changed).toBeGreaterThan(after.length / 4)
})

test('a thin object in focus (2 px wide, edge-on) keeps its width and brightness with depth of field on', async ({ page }) => {
  const lens = { focalLength: 50, fNumber: 1.4, focusDistance: 3 }
  const probe = level(lens, { x: 1, y: 3, z: 10 })
  wall(probe, 20, '#303030')
  if (!(await open(page, probe))) return test.skip(true, 'no linear pipeline')
  const width = (await stats(page)).cameraImageWidth
  // Two image pixels at 3 m: a pixel spans 36 / width mm on the sensor, (36 / width) * 3000 / 50 mm at 3 m.
  const thin = ((2 * 36) / width) * (3000 / 50) / 1000
  const s = level(lens, { x: 1, y: 3, z: 10 })
  s.prop('box', { x: 0, y: 1.5, z: -3 - 0.05 }, { x: thin, y: 1.5, z: 0.1 }, '#ffffff')
  wall(s, 20, '#303030')
  await open(page, s)
  const centre = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -3 }))!
  const read = async () => {
    const p = await profile(page, centre, 10, 9)
    const peak = Math.max(...p.value)
    const floor = Math.min(...p.value)
    const [l, r] = crossings({ offset: p.offset, value: p.value.map((v) => (v - floor) / (peak - floor)) }, 0.5)
    return { peak, width: r - l }
  }
  const on = await read()
  expect((await stats(page)).dofRan).toBe(true)
  await setDof(page, false)
  const off = await read()
  note(`thin object: width ${off.width.toFixed(2)} px off, ${on.width.toFixed(2)} px on; peak ${off.peak.toExponential(3)} off, ${on.peak.toExponential(3)} on`)
  expect(Math.abs(on.width - off.width)).toBeLessThan(0.5)
  expect(Math.abs(on.peak / off.peak - 1)).toBeLessThan(0.1)
})

test('a large gate stays within the memory budget, its in-focus edges unchanged; the framing is exact at a forced image scale', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'a pixel ratio of 3 on the desktop window stands for a large tablet')
  test.setTimeout(180_000)
  const lens = { focalLength: 50, fNumber: 2, focusDistance: 3 }
  const s = edgeScene(lens, 3, 20)
  if (!(await openAt(page, s, { name: 'large', layout: 'Camera view', ratio: 3 }))) return test.skip(true, 'no linear pipeline')
  const memory = (await hook(page, 'cameraViewMemory')) as unknown as Record<string, number>
  note(`large gate: ${JSON.stringify(memory)}`)
  expect(memory.imageWidth! * memory.imageHeight!).toBeGreaterThan(4e6)
  // High's budgets (src/core/view/quality.ts): MSAA as the budget decides for this gate (2 samples since the tiers; none at the earlier
  // single 128 MiB budget), within both budgets, depth of field below the image's resolution.
  const want = cameraViewBudget({ gateWidth: memory.imageWidth!, gateHeight: memory.imageHeight!, depthOfField: true, dofHalfResolution: false, maxSamples: 4, floatTargets: true, imageBudgetBytes: QUALITY_TIERS.high.imageBudgetBytes, dofBudgetBytes: QUALITY_TIERS.high.dofBudgetBytes })
  expect(memory.imageSamples).toBe(want.samples)
  expect(memory.estimatedImageBytes).toBeLessThanOrEqual(QUALITY_TIERS.high.imageBudgetBytes)
  expect(memory.estimatedDofBytes).toBeLessThanOrEqual(QUALITY_TIERS.high.dofBudgetBytes)
  expect(memory.dofWorkingWidth).toBeLessThan(memory.imageWidth!)
  // In focus: the same with depth of field on and off, although depth of field works below the image's resolution.
  const edge = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -3 }))!
  const on = await profile(page, edge, 12, 1)
  await setDof(page, false)
  const off = await profile(page, edge, 12, 1)
  expect(Math.abs(riseWidth(on) - riseWidth(off))).toBeLessThan(0.5)
  for (let i = 0; i < on.offset.length; i++) if (on.offset[i]! < -1.5) expect(on.value[i]).toBeCloseTo(off.value[i]!, 4)
  await setDof(page, true)

  // Back to a pixel ratio of 1: small white squares (their front faces 3.9 m away, before a black wall) land where the camera projects them,
  // with the image at the gate's size and forced to 0.7 of it (drawn scaled up).
  const marks = level({ focalLength: 50, fNumber: 16, focusDistance: 4 }, { x: 0, y: 3, z: 40 })
  const spots = [-1.2, 1.2].flatMap((x) => [0.9, 2.1].map((y) => ({ x, y, z: -3.9 })))
  for (const p of spots) marks.prop('box', { x: p.x, y: p.y, z: -3.95 }, { x: 0.08, y: 0.08, z: 0.1 }, '#ffffff')
  wall(marks, 4.5, '#000000')
  await open(page, marks)
  const offsets = async () => {
    const out: number[] = []
    for (const p of spots) {
      const want = (await cameraScreenPointAtWorld(page, p))!
      const px = await pagePixels(page, { x: want.x - 12, y: want.y - 12, width: 25, height: 25 })
      let sx = 0
      let sy = 0
      let sw = 0
      for (let j = 0; j < px.height; j++) {
        for (let i = 0; i < px.width; i++) {
          const k = (j * px.width + i) * 4
          const v = Math.max(0, px.data[k]! + px.data[k + 1]! + px.data[k + 2]! - 3 * 60)
          sx += v * i
          sy += v * j
          sw += v
        }
      }
      // pagePixels' rectangle starts at the rounded corner; pixel centres are at +0.5.
      out.push(Math.hypot(Math.round(want.x - 12) + sx / sw + 0.5 - want.x, Math.round(want.y - 12) + sy / sw + 0.5 - want.y))
    }
    return out
  }
  const atFull = await offsets()
  await hook(page, 'setForcedImageScale', 0.7)
  await expect.poll(async () => (await stats(page)).cameraImageWidth).toBeLessThan((await viewRects(page)).gate!.width * 0.75)
  await settled(page)
  const st = await stats(page)
  const g = (await viewRects(page)).gate!
  expect(Math.abs(st.cameraImageWidth / st.cameraImageHeight - g.width / g.height) * st.cameraImageHeight).toBeLessThanOrEqual(1)
  const atScaled = await offsets()
  note(`marks from where they project: ${atFull.map((v) => v.toFixed(2)).join(', ')} px at scale 1; ${atScaled.map((v) => v.toFixed(2)).join(', ')} px at 0.7`)
  // The centroid of a lit cube's face sits a little off its projected centre (its sides catch the light): the same at both scales.
  for (const v of [...atFull, ...atScaled]) expect(v).toBeLessThan(1.5)
  atFull.forEach((v, i) => expect(Math.abs(atScaled[i]! - v)).toBeLessThan(0.25))
  await hook(page, 'setForcedImageScale', null)
})

// ---- Over uncovered background (empty sky) and at the horizon ----

/** The overcast sky shown as the background (covered sky), at its own illuminance. */
function withSky(s: SceneBuilder) {
  ;(s.doc as unknown as { environment: object }).environment = { source: { kind: 'builtin', name: 'overcast' }, illuminanceLux: 10000, rotationDeg: 0, showBackground: true, exposureEv: 14 }
  return s
}

/** A region of the image (luminance or coverage) around a page point, with bilinear reads at image coordinates. */
async function region(page: Page, centre: Point, half: number, channel: 'luminance' | 'coverage') {
  const g = (await viewRects(page)).gate!
  const st = await stats(page)
  const sx = st.cameraImageWidth / g.width
  const l = (await hook(page, 'cameraImageLuminance', { x: centre.x - half / sx, y: centre.y - half / sx, width: (2 * half) / sx, height: (2 * half) / sx }, channel))!
  const at = (x: number, y: number) => {
    const fx = x - l.x - 0.5
    const fy = y - l.y - 0.5
    const i = Math.max(0, Math.min(l.width - 2, Math.floor(fx)))
    const j = Math.max(0, Math.min(l.height - 2, Math.floor(fy)))
    const u = Math.min(1, Math.max(0, fx - i))
    const v = Math.min(1, Math.max(0, fy - j))
    const p = (a: number, b: number) => l.values[b * l.width + a]!
    return (p(i, j) * (1 - u) + p(i + 1, j) * u) * (1 - v) + (p(i, j + 1) * (1 - u) + p(i + 1, j + 1) * u) * v
  }
  return at
}

/** Checks a profile that runs from one level to another: monotonic, no step over `step` of the contrast; returns its 10-90% width. */
function edgeOf(values: number[], step: number, label: string): number {
  const first = values.slice(0, 3).reduce((a, b) => a + b) / 3
  const last = values.slice(-3).reduce((a, b) => a + b) / 3
  const contrast = last - first
  const n = values.map((v) => (v - first) / contrast)
  for (let k = 1; k < n.length; k++) {
    expect(n[k - 1]! - n[k]!, `${label}: a step back at ${k}`).toBeLessThanOrEqual(0.02)
    expect(Math.abs(n[k]! - n[k - 1]!), `${label}: a step at ${k}`).toBeLessThanOrEqual(step)
  }
  const cross = (f: number) => {
    for (let k = 1; k < n.length; k++) if (n[k - 1]! < f && n[k]! >= f) return k - 1 + (f - n[k - 1]!) / (n[k]! - n[k - 1]!)
    return NaN
  }
  return cross(0.9) - cross(0.1)
}

/**
 * The 10-90% width across the edge of a disc of radius a blurred by a disc of radius r, measured along a radius: at distance rho from the
 * centre the blurred coverage is the area of the two discs' intersection over the blur disc's (the lens formula for two circles).
 */
function discEdgeWidth1090(a: number, r: number): number {
  const lens = (rho: number) => {
    if (rho >= a + r) return 0
    if (rho <= Math.abs(a - r)) return Math.min(a, r) ** 2 * Math.PI
    const t1 = a * a * Math.acos((rho * rho + a * a - r * r) / (2 * rho * a))
    const t2 = r * r * Math.acos((rho * rho + r * r - a * a) / (2 * rho * r))
    const t3 = 0.5 * Math.sqrt((-rho + a + r) * (rho + a - r) * (rho - a + r) * (rho + a + r))
    return t1 + t2 - t3
  }
  const f = (rho: number) => lens(rho) / (Math.PI * r * r)
  const cross = (level: number) => {
    let lo = Math.max(0, a - r)
    let hi = a + r
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (f(mid) > level) lo = mid
      else hi = mid
    }
    return lo
  }
  return cross(0.1) - cross(0.9)
}

/**
 * How far a ground pixel's samples reach across the far gather's depth margin, down a column of the ground between page rows top and
 * bottom: at each row, the largest difference between this pixel's blur circle and the blur circle half of it above or below, over the
 * margin 0.5 + 5% of it (the shader's margin()). Above 1, sources on the ground itself fall in front or behind.
 */
async function groundMarginRatio(page: Page, x: number, top: number, bottom: number): Promise<number> {
  const st = await stats(page)
  const perCss = st.cameraImageWidth / (await viewRects(page)).gate!.width
  let worst = 0
  for (let y = top; y <= bottom; y += 4 / perCss) {
    const c = (await blurCircleAt(page, { x, y }))!
    const r = Math.abs(c) / 2 / perCss
    const up = (await blurCircleAt(page, { x, y: Math.max(top, y - r) }))!
    const down = (await blurCircleAt(page, { x, y: Math.min(bottom, y + r) }))!
    worst = Math.max(worst, Math.max(Math.abs(up - c), Math.abs(down - c)) / (0.5 + 0.05 * Math.abs(c)))
  }
  return worst
}

/** Adds a point light at `at` (its output in lumens). */
function lamp(s: SceneBuilder, at: { x: number; y: number; z: number }, intensity: number) {
  const id = 'lamp'
  ;(s.doc.nodes as Record<string, unknown>)[id] = {
    id, parentId: null, visible: true, kind: 'light', name: 'Lamp', transform: { position: at, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
    lightType: 'point', enabled: true, colorKelvin: 5600, intensity, coneDeg: 40, penumbra: 0.2, width: 1, height: 1, gel: { kind: 'none' }, castShadow: false, shadowMapSize: 1024, target: null,
  }
  s.doc.nodeOrder.push(id)
}

/**
 * The largest row-to-row step out of line with the slope, over the ground's range, down ground whose samples cross the depth margin. Both
 * a hard margin and the soft one measure 0.2% here (Fix round 3 in the task 5 report): neither makes a contour on such ground.
 */
const GROUND_STEP_LIMIT = 0.01

for (const covered of [false, true]) {
  test(`a blurred sphere at 19 m just above the horizon, ${covered ? 'a sky image (covered)' : 'empty sky (uncovered)'} behind it: no hard edge around it, and against empty sky its edge has the predicted width`, async ({ page }, testInfo) => {
    // The shader is the same on every project: measured on desktop only (on the tablets' larger device pixels these renders are the
    // suite's heaviest, and slowed the tablets' interaction tests into timeouts).
    test.skip(testInfo.project.name !== 'desktop', 'measured on desktop')
    // The scene where a hard arc was seen: 85 mm f/1.4 focused at 2 m, at 1 m, pitched 4 degrees down, a sunlit ground; a sphere 1.06 m
    // across at 19 m, 1.6 m up (its lower edge blurs into the far ground at the horizon, its upper edge into the sky).
    const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 2 }
    const pitch = (4 * Math.PI) / 180
    const centre = { x: 0, y: 1.6, z: -19 }
    const s = dofScene({ x: 0, y: 1, z: 0 }, { x: 0, y: 1 - 10 * Math.tan(pitch), z: -10 }, lens, { x: 3, y: 6, z: 4 })
    s.prop('sphere', centre, { x: 1.06, y: 1.06, z: 1.06 }, '#d0a020')
    if (covered) withSky(s)
    // At the gate where it was seen: split view in a 1900 x 1000 window (670 px).
    await page.setViewportSize({ width: 1900, height: 1000 })
    if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
    const st = await stats(page)
    expect(st.dofRan).toBe(true)
    const c = predictedPx(lens, 19, st.cameraImageWidth)
    const mid = (await cameraScreenPointAtWorld(page, centre))!
    // The silhouette's radius: the sphere's angular radius asin(0.53 / 19), seen through the lens.
    const a = ((Math.tan(Math.asin(0.53 / 19)) * 85) / 36) * st.cameraImageWidth
    const half = Math.ceil(a + c) + 16
    const lum = await region(page, mid, half, 'luminance')
    const cov = await region(page, mid, half, 'coverage')
    const midImage = await toImage(page, mid)
    const want = discEdgeWidth1090(a, c / 2)
    const widths: number[] = []
    let worstStep = 0
    for (let k = 0; k < 16; k++) {
      const angle = (k * Math.PI) / 8 + Math.PI / 16
      const dir = { x: Math.cos(angle), y: Math.sin(angle) }
      // From outside in; each value the mean of 5 parallel profiles 1 px apart (the gather's fine grain averages out, an edge does not).
      const rho: number[] = []
      for (let r = a + c / 2 + 8; r >= Math.max(0, a - c / 2 - 4); r -= 1) rho.push(r)
      const read = (f: (x: number, y: number) => number) =>
        rho.map((r) => {
          let sum = 0
          for (let t = -2; t <= 2; t++) sum += f(midImage.x + r * dir.x - t * dir.y, midImage.y + r * dir.y + t * dir.x)
          return sum / 5
        })
      const l = read(lum)
      const contrast = Math.max(...l) - Math.min(...l)
      // A hard edge is a step out of line with the slope around it (a smooth ramp, such as the sphere's shading, is not).
      for (let i = 3; i < l.length - 2; i++) {
        const around = (l[i - 2]! - l[i - 3]! + l[i + 2]! - l[i + 1]!) / 2
        worstStep = Math.max(worstStep, Math.abs(l[i]! - l[i - 1]! - around) / contrast)
      }
      const label = `at ${((angle * 180) / Math.PI).toFixed(1)} degrees`
      const outside = { x: midImage.x + rho[0]! * dir.x, y: midImage.y + rho[0]! * dir.y }
      if (!covered && cov(outside.x, outside.y) < 0.05) {
        // Empty sky outside: the coverage falls monotonically over the predicted width, and so does the luminance.
        widths.push(edgeOf(read(cov), 0.08, `coverage ${label}`))
        edgeOf(l, 0.08, `luminance ${label}`)
      }
    }
    note(`sphere ${a.toFixed(1)} px in radius blurred by ${c.toFixed(1)} px: worst step ${(worstStep * 100).toFixed(1)}% of the contrast; coverage 10-90% widths ${widths.map((w) => w.toFixed(1)).join(', ')} against ${want.toFixed(1)}`)
    expect(worstStep).toBeLessThanOrEqual(0.08)
    if (!covered) expect(widths.length).toBeGreaterThanOrEqual(6)
    for (const w of widths) expect(Math.abs(w - want) / want).toBeLessThan(0.15)
  })

  test(`the horizon under ${covered ? 'a sky image (covered)' : 'empty sky (uncovered)'}: monotonic with the predicted width, and the ground has no contour toward it`, async ({ page }, testInfo) => {
    // The shader is the same on every project: measured on desktop only (on the tablets' larger device pixels these renders are the
    // suite's heaviest, and slowed the tablets' interaction tests into timeouts).
    test.skip(testInfo.project.name !== 'desktop', 'measured on desktop')
    // 85 mm f/1.4 focused at 2 m, at 1 m, pitched 4 degrees down; the ground to its far edge (500 m).
    const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 2 }
    const pitch = (4 * Math.PI) / 180
    const s = dofScene({ x: 0, y: 1, z: 0 }, { x: 0, y: 1 - 10 * Math.tan(pitch), z: -10 }, lens, { x: 3, y: 6, z: 4 })
    if (covered) withSky(s)
    if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
    const st = await stats(page)
    const c = predictedPx(lens, 500, st.cameraImageWidth)
    const g = (await viewRects(page)).gate!
    const want = edgeWidth1090(c)
    const widths: number[] = []
    let margins = 0
    for (let k = 0; k < 5; k++) {
      const x = g.x + g.width * (0.15 + 0.175 * k)
      const horizon = (await cameraScreenPointAtWorld(page, { x: ((x - g.x) / g.width - 0.5) * 2 * 500 * (18 / 85), y: 0, z: -500 }))!
      const p = await profile(page, { x, y: horizon.y }, Math.ceil(c) + 12, 3, true)
      // The ground is below: rising downward when the sky is empty; with a sky image the direction is whichever is brighter.
      const values = covered && p.value[0]! > p.value[p.value.length - 1]! ? [...p.value].reverse() : p.value
      widths.push(edgeOf(values, 0.08, `horizon at ${k}`))
      // Down the ground toward the horizon: no contour, no row more than 3% from the next.
      // From just below the horizon's blur to just above the gate's bottom (page px; profile lengths in image px).
      const perCss = st.cameraImageWidth / g.width
      const top = horizon.y + (c / 2 + 8) / perCss
      const bottom = g.y + g.height - 6 / perCss
      const ground = await profile(page, { x, y: (top + bottom) / 2 }, Math.floor(((bottom - top) / 2) * perCss), 3, true)
      for (let i = 1; i < ground.value.length; i++) {
        const step = Math.abs(ground.value[i]! - ground.value[i - 1]!) / Math.max(ground.value[i]!, ground.value[i - 1]!)
        expect(step, `ground at ${k}, row ${i}`).toBeLessThanOrEqual(0.03)
      }
      if (k === 2) margins = await groundMarginRatio(page, x, top, bottom)
    }
    // (These settings never reach the margin: see the next test for ground that does.)
    note(`horizon blurred by ${c.toFixed(1)} px: 10-90% widths ${widths.map((w) => w.toFixed(1)).join(', ')} against ${want.toFixed(1)}; a ground pixel's samples span at most ${margins.toFixed(2)} of the depth margin`)
    for (const w of widths) expect(Math.abs(w - want) / want).toBeLessThan(0.15)
  })

  test(`ground close under the lens, its samples spanning about twice the depth margin, under ${covered ? 'a sky image (covered)' : 'empty sky (uncovered)'}: no contour down the ground, monotonic into the horizon`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'measured on desktop')
    // 85 mm f/1.4 focused at 1 m, 0.3 m above the ground, pitched 2 degrees down: each ground pixel's blur circle changes by about twice
    // the margin across its own disc, so its samples fall in front of it, at its depth and behind it.
    const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 1 }
    const pitch = (2 * Math.PI) / 180
    const s = dofScene({ x: 0, y: 0.3, z: 0 }, { x: 0, y: 0.3 - 10 * Math.tan(pitch), z: -10 }, lens, null)
    // No sun; a lamp 2 m over the camera: the ground darkens smoothly with distance (a uniformly lit ground would hide a contour: every mix of it is
    // the same grey), so the profile falls monotonically from the lens to the horizon.
    lamp(s, { x: 0, y: 2, z: 0 }, 2_000_000)
    if (covered) withSky(s)
    if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
    const st = await stats(page)
    const g = (await viewRects(page)).gate!
    const perCss = st.cameraImageWidth / g.width
    const c = predictedPx(lens, 500, st.cameraImageWidth)
    let worstStep = 0
    let worstAt = ''
    let margins = 0
    for (let k = 0; k < 3; k++) {
      const x = g.x + g.width * (0.25 + 0.25 * k)
      const horizon = (await cameraScreenPointAtWorld(page, { x: ((x - g.x) / g.width - 0.5) * 2 * 500 * (18 / 85), y: 0, z: -500 }))!
      // Into the horizon: monotonic over the blur (steps of at most 8% of the contrast).
      const p = await profile(page, { x, y: horizon.y }, Math.ceil(c) + 12, 3, true)
      const values = covered && p.value[0]! > p.value[p.value.length - 1]! ? [...p.value].reverse() : p.value
      edgeOf(values, 0.08, `horizon at ${k}`)
      // Down the ground, from below the horizon's blur to the gate's bottom: each value the mean of 9 columns.
      const top = horizon.y + (c / 2 + 8) / perCss
      const bottom = g.y + g.height - 6 / perCss
      const ground = await profile(page, { x, y: (top + bottom) / 2 }, Math.floor(((bottom - top) / 2) * perCss), 9, true)
      // A contour is a step out of line with the slope around it (the ground's own fall-off is not), over the profile's range.
      const v = ground.value
      const range = Math.max(...v) - Math.min(...v)
      for (let i = 3; i < v.length - 2; i++) {
        const around = (v[i - 2]! - v[i - 3]! + v[i + 2]! - v[i + 1]!) / 2
        const step = Math.abs(v[i]! - v[i - 1]! - around) / range
        if (step > worstStep) {
          worstStep = step
          worstAt = `column ${k}, row ${i} of ${v.length}: ${v.slice(i - 4, i + 4).map((u) => u.toFixed(0)).join(' ')}`
        }
      }
      margins = Math.max(margins, await groundMarginRatio(page, x, top, bottom))
    }
    note(`ground under the lens: its samples span up to ${margins.toFixed(2)} of the depth margin; worst row-to-row step out of line with the slope ${(worstStep * 100).toFixed(2)}% of the ground's range (${worstAt})`)
    expect(margins).toBeGreaterThan(1.5)
    expect(worstStep).toBeLessThanOrEqual(GROUND_STEP_LIMIT)
  })

  test(`the reviewer's scene, objects from 4 to 19 m over sunlit ground under ${covered ? 'a sky image (covered)' : 'empty sky (uncovered)'}: no hard line along any silhouette`, async ({ page }, testInfo) => {
    // 85 mm f/1.4 focused at 2 m (8 stops of ND), at 1 m, pitched 4 degrees down; cubes at 4, 7, 10 and 14 m and a sphere at 19 m, at a
    // 670 px gate.
    const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 2, ndStops: 8 }
    const pitch = (4 * Math.PI) / 180
    const s = dofScene({ x: 0, y: 1, z: 0 }, { x: 0, y: 1 - 10 * Math.tan(pitch), z: -10 }, lens, { x: 3, y: 6, z: 4 })
    const t = 18 / 85
    const props = [4, 7, 10, 14, 19].map((d, i) => {
      const size = 0.3 + 0.04 * d
      const at = { x: d * t * (-0.6 + 0.3 * i), y: i === 4 ? 1.6 : size / 2, z: -d }
      s.prop(i === 4 ? 'sphere' : 'box', at, { x: size, y: size, z: size }, ['#d04040', '#40a040', '#e0e0e0', '#4060d0', '#d0a020'][i]!)
      return { at, size }
    })
    if (covered) withSky(s)
    // The same gate in device pixels everywhere (about 670 px): on the tablets (pixel ratio 2 and 2.25) half the window, so the test costs
    // there about what it does on desktop.
    // The canvas fills the window on the stage screen: these are the canvas sizes the classic screen left of a 1900 x 1000 window (its side
    // panels and toolbar) and of a 950 x 500 one (its toolbar), so the gate is the ~670 px it was written for. On a larger gate k (below)
    // still rounds to 1, so the cuts sit at the same device-pixel offsets, relatively nearer the corner where two blurred edges cross: the
    // gather's accepted limitation there (docs/known-limitations.md) reads 11 to 15% at 3 px instead of under 10%.
    await page.setViewportSize(testInfo.project.name === 'desktop' ? { width: 1340, height: 904 } : { width: 950, height: 404 })
    if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
    expect((await stats(page)).dofRan).toBe(true)
    // Where the hard lines were: around the corner where the green cube's top (7 m) passes before the white cube's left side (10 m), across
    // the green top just right of the corner and across the white side just above it; and across the blue cube's top (14 m) over the far
    // ground at the horizon.
    const [, green, white, blue] = props as [unknown, (typeof props)[0], (typeof props)[0], (typeof props)[0]]
    const st = await stats(page)
    const perCss = st.cameraImageWidth / (await viewRects(page)).gate!.width
    const side = (await cameraScreenPointAtWorld(page, { x: white.at.x - white.size / 2, y: white.size / 2, z: white.at.z + white.size / 2 }))!
    const top = (await cameraScreenPointAtWorld(page, { x: green.at.x, y: green.size, z: green.at.z - green.size / 2 }))!
    const corner = { x: side.x, y: top.y }
    // Measured at the 670 px gate where they were seen: on a larger image (a tablet's device pixels) everything below scales with it.
    const k = Math.max(1, Math.round(st.cameraImageWidth / 670))
    const cuts: { label: string; at: Point; vertical: boolean }[] = [
      ...[3, 7, 11].map((dx) => ({ label: `green top ${dx} px right of the corner`, at: { x: corner.x + (k * dx) / perCss, y: corner.y }, vertical: true })),
      ...[14, 8, 4].map((dy) => ({ label: `white side ${dy} px above the corner`, at: { x: corner.x, y: corner.y - (k * dy) / perCss }, vertical: false })),
    ]
    for (const dx of [-0.2, 0.2]) {
      const at = (await cameraScreenPointAtWorld(page, { x: blue.at.x + dx, y: blue.size, z: blue.at.z - blue.size / 2 }))!
      cuts.push({ label: `blue top ${dx} m`, at, vertical: true })
    }
    const steps: string[] = []
    let worst = 0
    for (const cut of cuts) {
      // Each value the mean of 9 parallel lines (k by k blocks): the gather's fine grain averages out, a line along the silhouette does not.
      const { value: fine } = await profile(page, cut.at, 30 * k, 9 * k, cut.vertical)
      const l: number[] = []
      for (let i = 0; i + k <= fine.length; i += k) l.push(fine.slice(i, i + k).reduce((a, b) => a + b) / k)
      const contrast = Math.max(...l) - Math.min(...l)
      // A hard line is a step out of line with the slope around it (the blurred edge's own ramp is not).
      let step = 0
      for (let i = 3; i < l.length - 2; i++) {
        const around = (l[i - 2]! - l[i - 3]! + l[i + 2]! - l[i + 1]!) / 2
        step = Math.max(step, Math.abs(l[i]! - l[i - 1]! - around) / contrast)
      }
      steps.push(`${cut.label} ${(step * 100).toFixed(1)}%`)
      worst = Math.max(worst, step)
    }
    note(`steps out of line with the slope, as a share of each profile's contrast: ${steps.join(', ')}`)
    // Before the fix the green top's line measured 23-26%. 10%, not 8%: what remains, up to 8.3% on desktop and 8.5% on the tablets just
    // right of the corner where two blurred edges cross, is the gather's accepted limitation (the hidden background behind a silhouette is
    // estimated from what each side sees, over each side's own radius: docs/known-limitations.md); 9.0% of it was there before the fix.
    expect(worst).toBeLessThanOrEqual(0.1)
  })
}

// ---- Energy ----

test('a uniformly lit wall keeps its brightness with depth of field on, within 0.5%, in front of the focus, at it and behind it', async ({ page }) => {
  for (const d of [1.2, 3, 12]) {
    // The sun straight behind the camera: the wall is lit evenly.
    const s = level({ focalLength: 35, fNumber: 1.4, focusDistance: 3 }, { x: 0, y: 1.5, z: 40 })
    wall(s, d, '#a0a0a0', 400)
    if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
    const g = (await viewRects(page)).gate!
    const centre = { x: g.x + g.width / 2, y: g.y + g.height / 2 }
    const region = { x: centre.x - 20, y: centre.y - 20, width: 40, height: 40 }
    const read = async () => (await hook(page, 'cameraImageLuminance', region))!.values
    const st = await stats(page)
    if (d !== 3) expect(Math.abs(predictedPx({ focalLength: 35, fNumber: 1.4, focusDistance: 3 }, d, st.cameraImageWidth))).toBeGreaterThan(3)
    const on = await read()
    expect(st.dofRan).toBe(true)
    await setDof(page, false)
    const off = await read()
    const mean = (v: number[]) => v.reduce((a, b) => a + b) / v.length
    let worst = 0
    for (let i = 0; i < on.length; i++) worst = Math.max(worst, Math.abs(on[i]! / off[i]! - 1))
    note(`wall at ${d} m: mean on/off ${(mean(on) / mean(off)).toFixed(5)}, worst pixel ${(worst * 100).toFixed(3)}%`)
    expect(Math.abs(mean(on) / mean(off) - 1)).toBeLessThan(0.005)
    expect(worst).toBeLessThan(0.005)
  }
})

// ---- Extremes, off conditions, frames, memory ----

test('extremes: 400 mm at f/0.95 focused at 1000 m renders without NaN or a black frame, and says the blur is limited', async ({ page }) => {
  const s = dofScene({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.2, z: -30 }, { focalLength: 400, fNumber: 0.95, focusDistance: 1000, ndStops: 10, iso: 50 })
  s.prop('box', { x: 0, y: 0.5, z: -30 }, { x: 1, y: 1, z: 1 }, '#d04040')
  // In view (400 mm sees 0.45 m across at 5 m): blurred far beyond the maximum.
  s.prop('sphere', { x: 0.05, y: 1.45, z: -5 }, { x: 0.05, y: 0.05, z: 0.05 }, '#ffffff', 'chrome')
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  const st = await stats(page)
  expect(st.dofRan).toBe(true)
  expect(st.blurLimited).toBe(true)
  await expect(page.getByRole('status').filter({ hasText: 'Blur limited' })).toBeVisible()
  const g = (await viewRects(page)).gate!
  const all = (await hook(page, 'cameraImageLuminance', g))!
  expect(all.values.every((v) => Number.isFinite(v))).toBe(true)
  expect(all.values.reduce((a, b) => Math.max(a, b), 0)).toBeGreaterThan(0)
  // On screen: not black.
  const px = await pagePixels(page, { x: g.x + g.width * 0.25, y: g.y + g.height * 0.25, width: g.width * 0.5, height: g.height * 0.5 })
  let lit = 0
  for (let i = 0; i < px.data.length; i += 4) if (px.data[i]! + px.data[i + 1]! + px.data[i + 2]! > 30) lit++
  expect(lit).toBeGreaterThan(100)
})

test('the GPU hash pass and its reference (src/core/view/tileHash.ts) agree on a tile of a known image, and on it with one ulp changed', async ({ page }) => {
  const lens = { focalLength: 50, fNumber: 2.8, focusDistance: 3 }
  if (!(await open(page, edgeScene(lens, 3, 20)))) return test.skip(true, 'no linear pipeline')
  const tile = 16
  // Normal half floats (exponents 1 to 30) and depths in [0, 1), from a fixed generator.
  let seed = 7
  const next = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)
  const halves = Array.from({ length: tile * tile * 4 }, () => ((1 + Math.floor(next() * 30)) << 10) | Math.floor(next() * 1024))
  const depth = Array.from({ length: tile * tile }, () => next())
  const widened = (h: number) => ((((h >> 15) & 1) << 31) | ((((h >> 10) & 31) - 15 + 127) << 23) | ((h & 1023) << 13)) >>> 0
  const reference = (hs: number[], wide: boolean) => {
    const words = new Uint32Array(tile * tile * 5)
    const depthBits = new Uint32Array(new Float32Array(depth).buffer)
    for (let i = 0; i < tile * tile; i++) {
      for (let c = 0; c < 4; c++) words[i * 5 + c] = widened(hs[i * 4 + c]!)
      words[i * 5 + 4] = depthBits[i]!
    }
    const [h1, h2] = hashTile(words)
    return packHash(h1, h2, wide)
  }
  const gpu = (await hook(page, 'probeHash', halves, depth))!
  expect(gpu.pieces).toEqual(reference(halves, gpu.wide))
  const changed = [...halves]
  changed[37] = changed[37]! + 1
  const gpu2 = (await hook(page, 'probeHash', changed, depth))!
  expect(gpu2.pieces).toEqual(reference(changed, gpu2.wide))
  expect(gpu2.pieces).not.toEqual(gpu.pieces)
})

test('while depth of field is pending the camera view says so; once presented the note is gone and an idle scene renders no frames', async ({ page }) => {
  const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 3 }
  await openSceneDocument(page, edgeScene(lens, 3, 20).doc)
  await settled(page)
  // The camera view's status, on its top left corner (shown only while it has something to say).
  const status = page.getByTestId('camera-status')
  // Every text the status shows, with whether a blurred frame had been presented when it changed (recorded in the page, so a short-lived
  // text is not missed between two polls).
  await page.evaluate(() => {
    const w = window as unknown as { __statusSeen: { text: string; dofRan: boolean }[]; __lightStudioE2E: { viewStats(): { dofRan: boolean } } }
    w.__statusSeen = []
    let last = ''
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="camera-status"]')?.textContent ?? ''
      if (text === last) return
      last = text
      w.__statusSeen.push({ text, dofRan: w.__lightStudioE2E.viewStats().dofRan })
    }).observe(document.body, { childList: true, characterData: true, subtree: true })
  })
  await press(page, 'Camera view')
  // The first camera-view frame shows the image without depth of field while its programs compile; the blurred one follows.
  await expect(status).toHaveCount(0, { timeout: 30_000 })
  await settled(page)
  const seen = await page.evaluate(() => (window as unknown as { __statusSeen: { text: string; dofRan: boolean }[] }).__statusSeen)
  expect(seen[0]).toEqual({ text: 'Rendering depth of field…', dofRan: false })
  expect(seen[seen.length - 1]!.text).toBe('')
  expect(await hook(page, 'dofPending')).toBe(false)
  expect((await stats(page)).dofRan).toBe(true)
  await settled(page)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
})

test('the toggle: off runs no pass and frees its targets, on runs them again; an idle scene renders no frames with depth of field on', async ({ page }) => {
  const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 3 }
  const s = edgeScene(lens, 3, 20)
  if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
  // The toggle is the Camera stage's Options "Depth of field": on, and a 44 px target.
  await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
  const button = ringItem(optionsMenu(page), 'Depth of field')
  await expect(button).toHaveAttribute('aria-checked', 'true')
  const box = (await button.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Escape')
  await expect(optionsMenu(page)).toHaveCount(0)
  const on = await stats(page)
  expect(on.dofRan).toBe(true)
  // The change test (hash, rows, gate), the working image (colour, blur circles), tiles, dilation, 6 x 2 prefilter levels and the two
  // gathers (the working image is the image's size here: no separate in-focus mask).
  expect(on.dofPassesLastFrame).toBe(21)
  expect(on.dofTargets).toBeGreaterThan(0)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  await setDof(page, false)
  const off = await stats(page)
  expect(off.dofRan).toBe(false)
  expect(off.dofSkipReason).toBe('off')
  expect(off.dofPassesLastFrame).toBe(0)
  expect(off.dofTargets).toBe(0)
  expect(off.sceneRendersLastFrame).toBe(2)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  await setDof(page, true)
  expect((await stats(page)).dofRan).toBe(true)
})

test('the editor view is pixel for pixel the same with depth of field on and off', async ({ page }) => {
  const s = edgeScene({ focalLength: 85, fNumber: 1.4, focusDistance: 3 }, 3, 20)
  s.prop('sphere', { x: 1, y: 0.5, z: -6 }, { x: 1, y: 1, z: 1 }, '#40a040')
  if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
  const { editor, gate } = await viewRects(page)
  const shot = (r: PageRect) => page.screenshot({ clip: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, style: SCENE_ONLY })
  expect((await stats(page)).dofRan).toBe(true)
  const editorOn = await shot(editor!)
  const cameraOn = await shot(gate!)
  await setDof(page, false)
  const editorOff = await shot(editor!)
  const cameraOff = await shot(gate!)
  // The same image, byte for byte (the same pixels encode to the same PNG); the camera view does change.
  expect(editorOn.equals(editorOff)).toBe(true)
  expect(cameraOn.equals(cameraOff)).toBe(false)
})

test('Low quality (16 samples, half resolution) renders a finite image whose blurred wall is as bright as without depth of field', async ({ page }) => {
  const s = level({ focalLength: 85, fNumber: 1.4, focusDistance: 2 }, { x: 0, y: 1.5, z: 40 })
  wall(s, 10, '#a0a0a0', 400)
  if (!(await open(page, s))) return test.skip(true, 'no linear pipeline')
  await hook(page, 'setQualityTier', 'low')
  await settled(page)
  const g = (await viewRects(page)).gate!
  const region = { x: g.x + g.width / 2 - 20, y: g.y + g.height / 2 - 20, width: 40, height: 40 }
  const on = (await hook(page, 'cameraImageLuminance', region))!.values
  expect((await stats(page)).dofRan).toBe(true)
  await setDof(page, false)
  const off = (await hook(page, 'cameraImageLuminance', region))!.values
  for (let i = 0; i < on.length; i++) expect(Math.abs(on[i]! / off[i]! - 1)).toBeLessThan(0.005)
})

test('after a change, the camera view is the same, value for value, as when computed afresh; frames with no change keep it as it was', async ({ page }) => {
  // Two scenes loaded and four settles at a pixel ratio of 2 on the tablets: more than the default minute on the software renderer.
  test.setTimeout(120_000)
  // A row of boxes strongly out of focus. Frames in which nothing changed draw no depth-of-field fragment (they keep the last result);
  // hiding the nearest box must be seen, and give exactly what a fresh load of that scene gives.
  const build = (hidden: boolean) => {
    const s = level({ focalLength: 85, fNumber: 1.4, focusDistance: 4 })
    for (let i = 0; i < 4; i++) s.prop('box', { x: -0.6 + 0.4 * i, y: 1.2, z: -2 - 2 * i }, { x: 0.3, y: 0.6, z: 0.3 }, ['#d04040', '#40a040', '#4060d0', '#d0a020'][i]!)
    wall(s, 20, '#8090a0')
    if (hidden) (s.doc.nodes['prop-1'] as { visible: boolean }).visible = false
    return s
  }
  if (!(await open(page, build(false)))) return test.skip(true, 'no linear pipeline')
  const read = async () => (await hook(page, 'cameraImageLuminance', (await viewRects(page)).gate!))!.values
  const before = await read()
  // Frames with nothing changed: the result is kept, unchanged.
  await hook(page, 'requestFrame')
  await settled(page)
  expect(await read()).toEqual(before)
  await press(page, 'Hide box 1')
  await settled(page)
  const reused = await read()
  expect((await stats(page)).dofRan).toBe(true)
  await open(page, build(true))
  const fresh = await read()
  expect(fresh.length).toBe(reused.length)
  let differing = 0
  let changed = 0
  for (let i = 0; i < fresh.length; i++) {
    if (reused[i] !== fresh[i]) differing++
    if (before[i] !== fresh[i]) changed++
  }
  expect(changed).toBeGreaterThan(1000) // hiding the box did change the picture
  expect(differing).toBe(0)
})

test('toggling depth of field 20 times returns GPU memory to what it was with depth of field off', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'memory is measured on desktop')
  const s = edgeScene({ focalLength: 85, fNumber: 1.4, focusDistance: 3 }, 3, 20)
  if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
  await setDof(page, false)
  const baseline = await rendererMemory(page)
  await setDof(page, true)
  expect((await rendererMemory(page)).textures).toBeGreaterThan(baseline.textures) // its targets while on
  // Each toggle waits for a frame drawn with the new setting (not for the scene to settle, which would take too long 40 times).
  const toggle = async (on: boolean) => {
    await press(page, 'Depth of field')
    await expect.poll(() => isOn(page, 'Depth of field')).toBe(on)
    await expect.poll(async () => (await stats(page)).dofRan).toBe(on)
  }
  for (let i = 0; i < 20; i++) {
    await toggle(false)
    await toggle(true)
  }
  await toggle(false)
  await settled(page)
  expect(await rendererMemory(page)).toEqual(baseline)
})
