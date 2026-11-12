import { expect, test, type Page } from '@playwright/test'
import { blurCircleMm, minFocusM } from '../src/core/optics/lens.js'
import { cameraScreenPointAtWorld, chooseLayout, framesRenderedDuring, openSceneDocument, pagePixels, press, rendererMemory, settled, viewRects, type PageRect } from './helpers.js'
import { dofScene, type Lens, type SceneBuilder } from './dofScenes.js'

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
  cameraImageLuminance(r: PageRect): Luminance | null
  setQualityTier(tier: string): void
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
async function open(page: Page, s: SceneBuilder, layout: 'Camera view' | 'Split view' = 'Camera view'): Promise<boolean> {
  await openSceneDocument(page, s.doc)
  // The first frame with depth of field compiles its programs (all of them in a strongly blurred scene) on the software renderer.
  await chooseLayout(page, layout, 20_000)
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
  const button = page.getByRole('button', { name: 'Depth of field', exact: true })
  if ((await button.getAttribute('aria-pressed')) !== String(on)) await press(page, 'Depth of field')
  await expect(button).toHaveAttribute('aria-pressed', String(on))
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

test('a small bright square behind the focus renders as a disc of the predicted blur circle at f/2 and f/4, and stopping down from f/2 to f/8 shrinks it by 4', async ({ page }) => {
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
    console.log(`f/${n}: square ${a.toFixed(2)} px, blur circle ${c.toFixed(2)} px, width at half maximum measured ${w.toFixed(2)} px, predicted ${want.toFixed(2)} px`)
    if (n !== 8) expect(Math.abs(w - want) / want, `f/${n}: measured ${w}, predicted ${want}`).toBeLessThan(0.1)
  }
  // The blur circles the measured widths imply (the square's own size taken out), f/2 against f/8: 4.
  const ratio = diameterFromFwhm(measured[2]!.a, measured[2]!.w) / diameterFromFwhm(measured[8]!.a, measured[8]!.w)
  console.log(`f/2 to f/8: blur circle ${ratio.toFixed(3)} times smaller (predicted ${(measured[2]!.c / measured[8]!.c).toFixed(3)})`)
  expect(Math.abs(ratio - 4) / 4).toBeLessThan(0.1)
})

// ---- Edges ----

/** A white panel at the focus distance whose right edge is on the axis, in front of a dark wall far behind (blurred). */
function edgeScene(lens: Lens, panelAt: number, wallAt: number, wallColour = '#303030') {
  const s = level(lens, { x: 1, y: 3, z: 10 })
  s.prop('box', { x: -1, y: 1.5, z: -panelAt - 0.05 }, { x: 2, y: 2, z: 0.1 }, '#ffffff')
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
  const [wOn, wOff, wHalf] = [riseWidth(on), riseWidth(off), riseWidth(half)]
  console.log(`edge 10-90%: off ${wOff.toFixed(3)} px, on ${wOn.toFixed(3)} px, half resolution ${wHalf.toFixed(3)} px`)
  expect(Math.abs(wOn - wOff)).toBeLessThan(0.5)
  expect(Math.abs(wHalf - wOff)).toBeLessThan(0.5)
  // The in-focus side, pixel for pixel: the panel is passed through untouched, also when the gathers run at half resolution.
  for (const p of [on, half]) for (let i = 0; i < p.offset.length; i++) if (p.offset[i]! < -1.5) expect(p.value[i]).toBeCloseTo(off.value[i]!, 4)
})

test('no halo: a sharp bright panel in focus does not brighten the blurred dark wall behind it beyond one pixel from its edge', async ({ page }) => {
  const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 3 }
  if (!(await open(page, edgeScene(lens, 3, 20)))) return test.skip(true, 'no linear pipeline')
  const st = await stats(page)
  expect(st.dofRan).toBe(true)
  const wallBlur = predictedPx(lens, 20, st.cameraImageWidth)
  expect(wallBlur).toBeGreaterThan(15) // strongly blurred
  const edge = (await cameraScreenPointAtWorld(page, { x: 0, y: 1.5, z: -3 }))!
  const p = await profile(page, edge, Math.ceil(wallBlur) + 20, 3)
  // The wall's level away from the panel (more than its blur circle from the edge).
  const far = p.value.filter((_, i) => p.offset[i]! > wallBlur + 5)
  const wallLevel = far.reduce((a, b) => a + b) / far.length
  const panel = Math.max(...p.value)
  expect(panel).toBeGreaterThan(5 * wallLevel)
  let worst = 0
  for (let i = 0; i < p.offset.length; i++) if (p.offset[i]! > 1) worst = Math.max(worst, p.value[i]! / wallLevel)
  console.log(`wall level ${wallLevel.toExponential(3)}, panel ${panel.toExponential(3)}, brightest wall pixel beyond 1 px: ${worst.toFixed(4)} x the wall`)
  expect(worst).toBeLessThan(1.02)
})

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
  console.log(`blurred foreground edge: blur circle ${c.toFixed(2)} px, 10-90% ${rise.toFixed(2)} px, predicted ${wantRise.toFixed(2)} px`)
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
    console.log(`wall at ${d} m: mean on/off ${(mean(on) / mean(off)).toFixed(5)}, worst pixel ${(worst * 100).toFixed(3)}%`)
    expect(Math.abs(mean(on) / mean(off) - 1)).toBeLessThan(0.005)
    expect(worst).toBeLessThan(0.005)
  }
})

// ---- Extremes, off conditions, frames, memory ----

test('extremes: 400 mm at f/0.95 focused at 1000 m renders without NaN or a black frame, and says the blur is limited', async ({ page }) => {
  const s = dofScene({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.2, z: -30 }, { focalLength: 400, fNumber: 0.95, focusDistance: 1000, ndStops: 10, iso: 50 })
  s.prop('box', { x: 0, y: 0.5, z: -30 }, { x: 1, y: 1, z: 1 }, '#d04040')
  s.prop('sphere', { x: 0.3, y: 1.4, z: -5 }, { x: 0.05, y: 0.05, z: 0.05 }, '#ffffff', 'chrome')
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

test('the toggle: off runs no pass (the targets are kept, nothing reallocated), on runs them again; an idle scene renders no frames with depth of field on', async ({ page }, testInfo) => {
  const lens = { focalLength: 85, fNumber: 1.4, focusDistance: 3 }
  const s = edgeScene(lens, 3, 20)
  if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
  const button = page.getByRole('button', { name: 'Depth of field', exact: true })
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  const box = (await button.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  const on = await stats(page)
  expect(on.dofRan).toBe(true)
  expect(on.dofPassesLastFrame).toBe(17)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  await setDof(page, false)
  const off = await stats(page)
  expect(off.dofRan).toBe(false)
  expect(off.dofSkipReason).toBe('off')
  expect(off.dofPassesLastFrame).toBe(0)
  expect(off.dofTargets).toBe(on.dofTargets)
  expect(off.sceneRendersLastFrame).toBe(2)
  expect(await framesRenderedDuring(page, 60)).toBe(0)
  await setDof(page, true)
  expect((await stats(page)).dofRan).toBe(true)
  void testInfo
})

test('the editor view is pixel for pixel the same with depth of field on and off', async ({ page }) => {
  const s = edgeScene({ focalLength: 85, fNumber: 1.4, focusDistance: 3 }, 3, 20)
  s.prop('sphere', { x: 1, y: 0.5, z: -6 }, { x: 1, y: 1, z: 1 }, '#40a040')
  if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
  const { editor, gate } = await viewRects(page)
  const shot = (r: PageRect) => page.screenshot({ clip: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } })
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

test('toggling depth of field 20 times does not grow GPU memory', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'memory is measured on desktop')
  const s = edgeScene({ focalLength: 85, fNumber: 1.4, focusDistance: 3 }, 3, 20)
  if (!(await open(page, s, 'Split view'))) return test.skip(true, 'no linear pipeline')
  // One round first: the first frame with depth of field on makes its targets.
  await setDof(page, false)
  await setDof(page, true)
  const baseline = await rendererMemory(page)
  // Each toggle waits for a frame drawn with the new setting (not for the scene to settle, which would take too long 40 times).
  const toggle = async (on: boolean) => {
    await press(page, 'Depth of field')
    await expect(page.getByRole('button', { name: 'Depth of field', exact: true })).toHaveAttribute('aria-pressed', String(on))
    await expect.poll(async () => (await stats(page)).dofRan).toBe(on)
  }
  for (let i = 0; i < 20; i++) {
    await toggle(false)
    await toggle(true)
  }
  await settled(page)
  expect(await rendererMemory(page)).toEqual(baseline)
})
