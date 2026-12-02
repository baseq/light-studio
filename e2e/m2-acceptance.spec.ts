import { type Page } from '@playwright/test'
import { cameraEv100, cameraExposureScale, shutterSeconds } from '../src/core/optics/exposure.js'
import { FALSE_COLOUR_BANDS, falseColourOf, stopsFromGrey } from '../src/core/optics/falseColour.js'
import { deliveryFrame } from '../src/core/optics/frame.js'
import { blurCircleMm, circleOfConfusion } from '../src/core/optics/lens.js'
import { releaseSelectedAim, test, expect, cacheStats, chooseLayout, closeObjects, deselect, dragEmptyArea, fill, fingers, freshScene, holdDrag, importModel, isOn, nodeIdOf, nodeNames, openObjects, press, readStoredScene, SCENE_ONLY, selectedName, selectNode, settled, viewRects, type PageRect, expectModelSize } from './helpers.js'

// The M2 acceptance journey (Task 9): a cinematographer's camera workflow, done through the UI (buttons, fields, taps on the touch projects),
// measured through the browser hook (src/engine/E2EHook.tsx) and predicted with src/core/optics. Three tests, each runnable alone: each
// builds the scene through the UI with `buildScene` (shared), then
//   1. Split, 50 mm f/2 focused on the cube: the cube is sharp, the cube 4 m behind it blurred by the predicted amount;
//   2. Auto ISO, False colour on the 18% grey ball's lit face, the 2.39:1 guide;
//   3. a reload restores the camera, its lens and exposure, the active camera and the scene; the layout (editor state) does not come back.
// No console errors in any phase of any of them. A fourth, small test covers a defect the journey found (Set from view left the editor view
// inside the camera's own body; fixed by ruling R9-1).

type Point = { x: number; y: number }
type Vec = { x: number; y: number; z: number }
type Quat = Vec & { w: number }
type Rgb = [number, number, number]
type Transform = { position: Vec; rotation: Quat; scale: Vec }
type StoredNode = {
  id: string
  kind: string
  name: string
  transform: Transform
  [k: string]: unknown
}
type StoredCamera = StoredNode & { focalLength: number; fNumber: number; focusDistance: number; iso: number; shutterAngle: number; frameRate: number; ndStops: number; sensorWidth: number; sensorHeight: number; frameGuide: string }
type StoredScene = { nodes: Record<string, StoredNode>; nodeOrder: string[]; activeCameraId: string | null; assets: Record<string, unknown> }

type Hook = {
  viewStats(): { cameraImageWidth: number; cameraImageHeight: number; dofRan: boolean; dofMaxDiameterPx: number; camerasHiddenAroundEditor: number }
  blurCircleAt(p: Point): number | null
  cameraImageLuminance(r: PageRect): { x: number; y: number; width: number; height: number; values: number[] } | null
  cameraScreenPointAtWorld(w: Vec): Point | null
  cameraSignalAt(p: Point): { signal: number; clipped: boolean } | null
  canvasPixels(r: PageRect): { data: number[] } | null
  meterAverage(view: 'editor' | 'camera'): number | null
  cameraPipeline(): string
  editorCamera(): { position: Vec; target: Vec }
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

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const note = (page: Page) => page.getByRole('status', { name: 'Camera exposure note' })
/** Records a measurement in the test's annotations (read in the JSON or HTML report). */
const measured = (type: string, description: string) => test.info().annotations.push({ type, description })

// ---- Vectors ----

const add = (a: Vec, b: Vec, k = 1): Vec => ({ x: a.x + k * b.x, y: a.y + k * b.y, z: a.z + k * b.z })
const sub = (a: Vec, b: Vec): Vec => add(a, b, -1)
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z
const length = (a: Vec) => Math.sqrt(dot(a, a))
const unit = (a: Vec): Vec => add({ x: 0, y: 0, z: 0 }, a, 1 / length(a))
/** A vector turned by a unit quaternion (as three's Vector3.applyQuaternion). */
function rotate(q: Quat, v: Vec): Vec {
  const tx = 2 * (q.y * v.z - q.z * v.y)
  const ty = 2 * (q.z * v.x - q.x * v.z)
  const tz = 2 * (q.x * v.y - q.y * v.x)
  return { x: v.x + q.w * tx + q.y * tz - q.z * ty, y: v.y + q.w * ty + q.z * tx - q.x * tz, z: v.z + q.w * tz + q.x * ty - q.y * tx }
}
const DEG = 180 / Math.PI

// ---- The scene ----
//
// The editor camera starts at (4, 3, 6) looking at the origin (src/engine/Viewport.tsx). Seen from above it looks along -TOWARD; RIGHT is
// to its right. The journey leaves that direction alone (it only tilts the view down less and moves it closer), so the scene is laid out
// along these two directions, and every prediction is made from the transforms the app stored, not from this layout.

const AZIMUTH = Math.atan2(4, 6)
const TOWARD: Vec = { x: Math.sin(AZIMUTH), y: 0, z: Math.cos(AZIMUTH) }
const RIGHT: Vec = { x: Math.cos(AZIMUTH), y: 0, z: -Math.sin(AZIMUTH) }
/** The cube, brought 1.5 m toward the view and a little right; turned (about Y, by the azimuth) so its +Z face faces the view. */
const CUBE: Vec = add(add({ x: 0, y: 0.5, z: 0 }, TOWARD, 1.5), RIGHT, 0.25)
/** The second cube: 4 m behind the first along the floor, away from the view, and 1.75 m to the left so the first does not hide it. */
const FAR_CUBE: Vec = add(add(CUBE, TOWARD, -4), RIGHT, -1.75)
/** The 25 cm 18% grey ball: on the floor beside the cube, on its left and a little nearer. */
const BALL: Vec = add(add({ x: CUBE.x, y: 0.125, z: CUBE.z }, RIGHT, -1), TOWARD, 0.3)
/** The Fresnel spot: up and to the left of where the camera will be, aimed at the cube's centre. Its cone takes in both cubes and the ball. */
const SPOT: Vec = { x: 1.85, y: 2.79, z: 4.58 }
const SPOT_CONE_DEG = 90

/** The editor camera's tilt and distance the journey frames the shot at (from 22.6 degrees down at 7.8 m). */
const VIEW_PITCH_DEG = 15
const VIEW_DISTANCE = 5

/** A rotation's Euler angles in the inspector (degrees, order YXZ) that point a light's -Z (where it shines) from `from` to `to`. */
function aim(from: Vec, to: Vec): { x: number; y: number } {
  const d = sub(to, from)
  return { x: Math.asin(d.y / length(d)) * DEG, y: Math.atan2(-d.x, -d.z) * DEG }
}

const fixed = (n: number) => n.toFixed(3)

/** Types a node's position (and, given, its rotation about Y) into the inspector. */
async function place(page: Page, p: Vec, rotationY?: number, rotationX?: number) {
  await fill(page, 'Position X', fixed(p.x))
  await fill(page, 'Position Y', fixed(p.y))
  await fill(page, 'Position Z', fixed(p.z))
  if (rotationX !== undefined || rotationY !== undefined) await releaseSelectedAim(page) // freed to be turned (aim-lock design)
  if (rotationX !== undefined) await fill(page, 'Rotation X', fixed(rotationX))
  if (rotationY !== undefined) await fill(page, 'Rotation Y', fixed(rotationY))
  // The field shows metres to 2 decimals (live-fields design, rule 2).
  await expect(field(page, 'Position Z')).toHaveValue(String(Math.round(p.z * 100) / 100 + 0))
}

async function storedScene(page: Page): Promise<StoredScene | null> {
  try {
    return JSON.parse(await readStoredScene(page)) as StoredScene
  } catch {
    return null // being written
  }
}
const byName = (s: StoredScene, name: string) => Object.values(s.nodes).find((n) => n.name === name)
/** The stored camera, or null while the scene file is being written or does not have it yet (for polling). */
async function cameraNow(page: Page): Promise<StoredCamera | null> {
  const s = await storedScene(page)
  return s ? ((byName(s, 'Camera 1') as StoredCamera | undefined) ?? null) : null
}
async function storedCamera(page: Page): Promise<StoredCamera> {
  const c = await cameraNow(page)
  if (!c) throw new Error('no stored camera')
  return c
}

/** Console errors and page errors, each with the phase it came in. */
function watchErrors(page: Page): { errors: string[]; phase(name: string): void } {
  const errors: string[] = []
  let phase = 'set up'
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${phase}: ${m.text()} ${JSON.stringify(m.location())}`)
  })
  page.on('pageerror', (e) => errors.push(`${phase}: ${e.message}`))
  return { errors, phase: (name) => void (phase = name) }
}

const isTouch = (page: Page) => page.evaluate(() => navigator.maxTouchPoints > 0)

/**
 * Frames the shot in the editor view as a user would: a drag upward tilts the view down less (the orbit turns 2 pi per canvas height), then
 * a two-finger spread (touch) or the wheel (desktop) brings the view closer (each wheel step is 0.95; a spread by the fingers' distance
 * ratio). The orbit target stays at the origin; the outcome is read from the app afterwards, so the gestures need not land exactly.
 */
async function frameTheShot(page: Page) {
  const canvas = (await page.locator('canvas').boundingBox())!
  const start = await hook(page, 'editorCamera')
  const startOffset = sub(start.position, start.target)
  const startPitch = Math.asin(startOffset.y / length(startOffset)) * DEG
  await dragEmptyArea(page, { dx: 0, dy: -(((startPitch - VIEW_PITCH_DEG) / DEG) * canvas.height) / (2 * Math.PI) })
  await settled(page)
  const ratio = VIEW_DISTANCE / length(startOffset)
  const centre = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 }
  if (await isTouch(page)) {
    const f = await fingers(page)
    const from = 60
    const to = from / ratio
    await f.down(1, { x: centre.x - from, y: centre.y + 120 })
    await f.down(2, { x: centre.x + from, y: centre.y + 120 })
    for (let i = 1; i <= 8; i++) {
      const half = from + ((to - from) * i) / 8
      await f.move(1, { x: centre.x - half, y: centre.y + 120 })
      await f.move(2, { x: centre.x + half, y: centre.y + 120 })
    }
    await f.up(1)
    await f.up(2)
    await f.done()
  } else {
    await page.mouse.move(centre.x, centre.y)
    for (let i = 0; i < Math.round(Math.log(ratio) / Math.log(0.95)); i++) await page.mouse.wheel(0, -100)
  }
  await settled(page)
  const view = await hook(page, 'editorCamera')
  const offset = sub(view.position, view.target)
  measured('editor view framed', `${length(offset).toFixed(2)} m from the target, ${(Math.asin(offset.y / length(offset)) * DEG).toFixed(1)} degrees down (from ${length(startOffset).toFixed(2)} m, ${startPitch.toFixed(1)} degrees)`)
  return view
}

type Built = { cube: string; farCube: string; ball: string; camera: string; errors: ReturnType<typeof watchErrors> }

/**
 * The scene, through the UI: the cube imported, moved and turned to face the view; a Fresnel spot placed, aimed at it and its cone widened;
 * the 18% grey ball beside the cube; a second cube imported 4 m behind; the shot framed in the editor view; a camera added and "Set from
 * view". Then the split layout. Returns the node ids. Skips (tablets) or fails (desktop) without the linear camera-view pipeline.
 */
async function buildScene(page: Page): Promise<Built> {
  const errors = watchErrors(page)
  await freshScene(page)

  // 1. The cube.
  await importModel(page, 'e2e/fixtures/cube.glb')
  await expectModelSize(page, ['1', '1', '1'])
  await place(page, CUBE, AZIMUTH * DEG)

  // 2. A Fresnel spot aimed at it.
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await expect.poll(() => selectedName(page)).toBe('Fresnel spot 1')
  const spotAim = aim(SPOT, CUBE)
  await place(page, SPOT, spotAim.y, spotAim.x)
  await fill(page, 'Cone angle value', String(SPOT_CONE_DEG))

  // 3. The 18% grey ball beside it.
  await press(page, 'Add')
  await press(page, 'Grey ball')
  await expect.poll(() => selectedName(page)).toBe('Grey ball 1')
  await place(page, BALL)

  // 4. A second cube, 4 m behind.
  await importModel(page, 'e2e/fixtures/cube.glb')
  await expect.poll(async () => (await nodeNames(page)).filter((n) => n === 'cube').length).toBe(2)
  await fill(page, 'Name', 'Far cube')
  await expect.poll(() => selectedName(page)).toBe('Far cube')
  await place(page, FAR_CUBE, AZIMUTH * DEG)

  // 5. The shot framed in the editor view, then a camera, Set from view.
  errors.phase('set up: frame')
  await deselect(page)
  await expect.poll(async () => (await cacheStats(page)).models, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
  const view = await frameTheShot(page)
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect.poll(() => selectedName(page)).toBe('Camera 1')
  // The Camera ring is in the Camera stage: stepping there and back draws frames, in which the orbit's damping can still carry the editor
  // camera on by fractions of a millimetre. The pose Set from view copies is the one it has when it is pressed.
  await settled(page)
  const pose = await hook(page, 'editorCamera')
  expect(length(sub(pose.position, view.position))).toBeLessThan(0.01)
  await press(page, 'Set from view')
  // The camera is where the editor camera is, facing the same way: toward the orbit target (within a millimetre: the orbit's damping can
  // still move the editor camera by fractions of one after the view has stopped redrawing).
  await expect
    .poll(async () => {
      const c = await cameraNow(page)
      return c ? length(sub(c.transform.position, pose.position)) : Infinity
    }, { timeout: 15_000 })
    .toBeLessThan(1e-3)
  const cam = await storedCamera(page)
  const forward = rotate(cam.transform.rotation, { x: 0, y: 0, z: -1 })
  expect(dot(forward, unit(sub(pose.target, cam.transform.position)))).toBeGreaterThan(0.99999)

  // 6. Split.
  errors.phase('set up: split')
  await chooseLayout(page, 'Split view', 20_000)
  await settled(page)
  if ((await hook(page, 'cameraPipeline')) !== 'linear') {
    if (test.info().project.name === 'desktop') throw new Error('the linear camera-view pipeline (half-float targets) is required on desktop')
    test.skip(true, 'no linear camera-view pipeline')
  }
  const ids = { cube: await nodeIdOf(page, 'cube'), farCube: await nodeIdOf(page, 'Far cube'), ball: await nodeIdOf(page, 'Grey ball 1'), camera: await nodeIdOf(page, 'Camera 1') }
  return { ...ids, errors }
}

/** The camera, its lens and the scene's geometry as stored, for the predictions. */
type Geometry = { camera: StoredCamera; forward: Vec; cubeFace: Vec; farFace: Vec; farLeftEdge: Vec; ballLitPoint: Vec; ball: StoredNode }

/**
 * Where things are, from the stored scene. A cube's front face is its +Z face (turned toward the camera); its centre is the node's position
 * plus half a metre along the node's turned +Z (the fixture's cube is 1 m, centred on its origin).
 */
async function geometry(page: Page): Promise<Geometry> {
  const s = (await storedScene(page))!
  const camera = byName(s, 'Camera 1') as StoredCamera
  const face = (n: StoredNode) => add(n.transform.position, rotate(n.transform.rotation, { x: 0, y: 0, z: 0.5 }))
  const cube = byName(s, 'cube')!
  const far = byName(s, 'Far cube')!
  const ball = byName(s, 'Grey ball 1')!
  const spot = byName(s, 'Fresnel spot 1')!
  // The ball's lit face: the point of its surface facing the spot (its radius is half its scale: a unit-diameter sphere scaled).
  const toSpot = unit(sub(spot.transform.position, ball.transform.position))
  return {
    camera,
    forward: rotate(camera.transform.rotation, { x: 0, y: 0, z: -1 }),
    cubeFace: face(cube),
    farFace: face(far),
    farLeftEdge: add(face(far), rotate(far.transform.rotation, { x: -0.5, y: 0, z: 0 })),
    ballLitPoint: add(ball.transform.position, toSpot, ball.transform.scale.x / 2),
    ball,
  }
}

/**
 * The distance the app focuses at for a world point: measured from the lens (the camera node's position, the centre of projection) along
 * the optical axis (the camera's -Z), as the depth of field computes it per pixel (a plane of focus, not a sphere).
 */
const axialDistance = (g: Geometry, p: Vec) => dot(sub(p, g.camera.transform.position), g.forward)

/** 50 mm and f/2 with the inspector's controls, then the focus distance on the cube's front face. Returns the geometry. */
async function lensOnTheCube(page: Page): Promise<Geometry> {
  await selectNode(page, 'Camera 1')
  await press(page, '50 mm')
  await fill(page, 'Aperture', '2')
  // Three stops of ND: at f/2 and 180 degrees, the spot needs less than ISO 50 without it (Auto would clamp there, 0.2 stops over).
  await fill(page, 'ND value', '3')
  const before = await geometry(page)
  // The inspector shows the focus distance, not the distance to an object: it is set from the stored transforms, the cube's front face
  // centre's distance from the lens along the optical axis.
  const focus = axialDistance(before, before.cubeFace)
  await fill(page, 'Focus distance value', fixed(focus))
  await expect.poll(async () => (await cameraNow(page))?.focusDistance, { timeout: 15_000 }).toBe(Number(fixed(focus)))
  const g = await geometry(page)
  expect(g.camera).toMatchObject({ focalLength: 50, fNumber: 2, ndStops: 3 })
  await deselect(page)
  await settled(page)
  return g
}

/** The page point a world point lands on in the camera view, required inside the gate (at least `margin` CSS px in). */
async function inGate(page: Page, world: Vec, margin = 4): Promise<Point> {
  const p = (await hook(page, 'cameraScreenPointAtWorld', world))!
  const g = (await viewRects(page)).gate!
  expect(p.x >= g.x + margin && p.x <= g.x + g.width - margin && p.y >= g.y + margin && p.y <= g.y + g.height - margin, `${JSON.stringify(world)} at ${JSON.stringify(p)} in ${JSON.stringify(g)}`).toBe(true)
  return p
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
const near = (a: readonly number[], b: readonly number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance)
const bytes = (rgb: readonly number[]): Rgb => rgb.map((v) => Math.round(v * 255)) as Rgb
/** What false colour shows for a signal: its band's colour, or grey at the signal between bands. */
const shownFor = (signal: number): Rgb => {
  const band = falseColourOf(signal)
  return band ? bytes(band) : ([0, 0, 0].map(() => Math.round((signal / 100) * 255)) as Rgb)
}
const bandName = (signal: number) => FALSE_COLOUR_BANDS.find((b) => signal >= b.from && (signal < b.to || (b.to >= 100 && signal <= 100)))?.name ?? 'between bands (grey)'

// ---- Edge spread (as e2e/dof.spec.ts measures it) ----

/** The image's luminance along the row through page point `p`, `half` image pixels either side, averaged over `rows` rows; offsets in image pixels from p. */
async function rowProfile(page: Page, p: Point, half: number, rows: number): Promise<{ offset: number[]; value: number[] }> {
  const g = (await viewRects(page)).gate!
  const st = await hook(page, 'viewStats')
  const sx = st.cameraImageWidth / g.width
  const sy = st.cameraImageHeight / g.height
  const l = (await hook(page, 'cameraImageLuminance', { x: p.x - half / sx, y: p.y - rows / 2 / sy, width: (2 * half) / sx, height: rows / sy }))!
  const centre = ((p.x - g.x) / g.width) * st.cameraImageWidth
  const offset: number[] = []
  const value: number[] = []
  for (let i = 0; i < l.width; i++) {
    let sum = 0
    for (let j = 0; j < l.height; j++) sum += l.values[j * l.width + i]!
    value.push(sum / l.height)
    offset.push(l.x + i + 0.5 - centre)
  }
  return { offset, value }
}

/** Where a profile first rises through `level` from the left (linear interpolation between pixels). */
function risesThrough(p: { offset: number[]; value: number[] }, level: number): number {
  for (let i = 1; i < p.value.length; i++) {
    const [a, b] = [p.value[i - 1]!, p.value[i]!]
    if (a < level && b >= level) return p.offset[i - 1]! + ((level - a) / (b - a)) * (p.offset[i]! - p.offset[i - 1]!)
  }
  return NaN
}

/** The 10% to 90% rise of a dark-to-bright edge profile, between the means of its first and last four pixels. */
function rise1090(p: { offset: number[]; value: number[] }): number {
  const lo = p.value.slice(0, 4).reduce((a, b) => a + b) / 4
  const hi = p.value.slice(-4).reduce((a, b) => a + b) / 4
  const n = { offset: p.offset, value: p.value.map((v) => (v - lo) / (hi - lo)) }
  return risesThrough(n, 0.9) - risesThrough(n, 0.1)
}

/**
 * A row of pixels blurred by a uniform disc of diameter `c` pixels: each pixel takes the share of the disc that falls on each neighbour's
 * one-pixel-wide strip (a circular segment's area: R^2 acos(-x/R) + x sqrt(R^2 - x^2) below x). The ends are held at their values.
 */
function blurredByDisc(values: number[], c: number): number[] {
  const r = c / 2
  const below = (x: number) => (x <= -r ? 0 : x >= r ? Math.PI * r * r : r * r * Math.acos(-x / r) + x * Math.sqrt(r * r - x * x))
  const reach = Math.ceil(r + 0.5)
  const weights: number[] = []
  for (let k = -reach; k <= reach; k++) weights.push((below(k + 0.5) - below(k - 0.5)) / (Math.PI * r * r))
  return values.map((_, i) => weights.reduce((sum, w, j) => sum + w * values[Math.min(values.length - 1, Math.max(0, i + j - reach))]!, 0))
}

async function setDepthOfField(page: Page, on: boolean) {
  if ((await isOn(page, 'Depth of field')) !== on) await press(page, 'Depth of field')
  await expect.poll(() => isOn(page, 'Depth of field')).toBe(on)
  await settled(page)
}

// ---- The journey ----

test('M2 journey, 1 of 3: a camera set from the view, in split at 50 mm f/2 focused on the cube: the cube is sharp, the cube 4 m behind blurred by the predicted amount', async ({ page }) => {
  const built = await buildScene(page)
  built.errors.phase('lens')
  const g = await lensOnTheCube(page)
  const st = await hook(page, 'viewStats')
  expect(st.dofRan).toBe(true)
  const width = st.cameraImageWidth
  const toPx = (mm: number) => (mm / g.camera.sensorWidth) * width
  const coc = toPx(circleOfConfusion(g.camera.sensorWidth, g.camera.sensorHeight))

  // The cube: its front face is inside the depth of field (the blur-circle pass's own reading under the circle of confusion), at its centre
  // and toward its corners.
  built.errors.phase('measure')
  const facePoints = [{ x: 0, y: 0 }, { x: -0.35, y: -0.35 }, { x: 0.35, y: -0.35 }, { x: -0.35, y: 0.35 }, { x: 0.35, y: 0.35 }]
  const cubeNode = byName((await storedScene(page))!, 'cube')!
  const cubeReadings: string[] = []
  for (const o of facePoints) {
    const world = add(g.cubeFace, rotate(cubeNode.transform.rotation, { x: o.x, y: o.y, z: 0 }))
    const got = (await hook(page, 'blurCircleAt', await inGate(page, world)))!
    const want = toPx(blurCircleMm(50, 2, g.camera.focusDistance, axialDistance(g, world)))
    cubeReadings.push(`${got.toFixed(3)} (${want.toFixed(3)})`)
    expect(Math.abs(got), `cube face at ${JSON.stringify(o)}: ${got} px, the circle of confusion ${coc} px`).toBeLessThan(coc)
  }
  const atFocus = (await hook(page, 'blurCircleAt', await inGate(page, g.cubeFace)))!
  expect(Math.abs(atFocus)).toBeLessThan(0.1)

  // The far cube, 4 m behind along the floor: its front face's blur circle, predicted by the thin-lens formula at its distance along the axis.
  const farDistance = axialDistance(g, g.farFace)
  const want = toPx(blurCircleMm(50, 2, g.camera.focusDistance, farDistance))
  expect(want).toBeLessThan(st.dofMaxDiameterPx) // not limited by the tier's maximum
  const got = (await hook(page, 'blurCircleAt', await inGate(page, g.farFace)))!
  // The edge spread: across the far cube's left edge (the cube in front, the floor far behind it), the 10% to 90% rise in image pixels.
  // Predicted: the same edge without depth of field (as rendered: its anti-aliased pixel and the face's shading) blurred by a uniform disc
  // of the predicted diameter, each image pixel taking the disc's share over its own width. (A disc's 10-90% width alone would leave out the
  // pixels: at 4 px of blur on the desktop's small split gate they add a third.)
  const edge = await inGate(page, g.farLeftEdge, 30)
  const half = Math.ceil(want) + 14
  const on = await rowProfile(page, edge, half, 3)
  await setDepthOfField(page, false)
  const off = await rowProfile(page, edge, half, 3)
  await setDepthOfField(page, true)
  const predicted = { offset: off.offset, value: blurredByDisc(off.value, want) }
  const [onWidth, predictedWidth, offWidth] = [rise1090(on), rise1090(predicted), rise1090(off)]
  const ground = on.value.slice(0, 4).reduce((a, b) => a + b) / 4
  const face = on.value.slice(-4).reduce((a, b) => a + b) / 4
  measured(
    'blur',
    `image ${width} px, circle of confusion ${coc.toFixed(2)} px; focus ${g.camera.focusDistance} m; cube face blur circles ${cubeReadings.join(', ')} px (predicted in brackets); far cube at ${farDistance.toFixed(3)} m (${(farDistance - g.camera.focusDistance).toFixed(3)} m behind the focus): blur circle ${got.toFixed(3)} px against ${want.toFixed(3)} px predicted (${((got / want - 1) * 100).toFixed(2)}%); its edge 10-90% ${onWidth.toFixed(3)} px against ${predictedWidth.toFixed(3)} px predicted (${((onWidth / predictedWidth - 1) * 100).toFixed(1)}%), ${offWidth.toFixed(3)} px without depth of field; floor ${ground.toFixed(2)}, face ${face.toFixed(2)} nits`,
  )
  expect(face / ground).toBeGreaterThan(3) // a clear edge
  expect(Math.abs(got / want - 1), `blur circle ${got} px, predicted ${want} px`).toBeLessThan(0.15)
  expect(Math.abs(onWidth / predictedWidth - 1), `edge spread ${onWidth} px, predicted ${predictedWidth} px`).toBeLessThan(0.15)
  expect(onWidth).toBeGreaterThan(offWidth + 1) // blurred, not just its own anti-aliasing
  expect(built.errors.errors).toEqual([])
})

/** The camera's Auto ISO, pressed in its inspector; waits until it has metered and set the ISO, and frames have stopped. */
async function autoIso(page: Page): Promise<StoredCamera> {
  await selectNode(page, 'Camera 1')
  await press(page, 'Auto ISO')
  await expect(button(page, 'Auto ISO')).toBeEnabled({ timeout: 30_000 })
  await expect(note(page)).not.toHaveText('Metering…')
  await expect.poll(async () => (await cameraNow(page))?.iso ?? 800, { timeout: 15_000 }).not.toBe(800) // a new camera's ISO
  await settled(page)
  return storedCamera(page)
}

const ev100Of = (c: StoredCamera) => cameraEv100(c.fNumber, shutterSeconds(c.shutterAngle, c.frameRate), c.iso, c.ndStops)

async function setFalseColour(page: Page, on: boolean) {
  if ((await isOn(page, 'False colour')) !== on) await press(page, 'False colour')
  await expect.poll(() => isOn(page, 'False colour')).toBe(on)
  await settled(page)
}

/** Chooses a frame guide in the camera's inspector. */
async function chooseGuide(page: Page, label: string) {
  await selectNode(page, 'Camera 1')
  await field(page, 'Frame guide').selectOption({ label })
  await expect.poll(async () => (await cameraNow(page))?.frameGuide, { timeout: 15_000 }).toBe(label)
  await deselect(page)
  await settled(page)
}

/** The false-colour signal at the ball's lit face and what the screen shows there (false colour on). */
async function ballReading(page: Page, g: Geometry): Promise<{ signal: number; clipped: boolean; shown: Rgb; stops: number }> {
  const p = await inGate(page, g.ballLitPoint)
  const { signal, clipped } = (await hook(page, 'cameraSignalAt', p))!
  return { signal, clipped, shown: await canvasAt(page, p), stops: stopsFromGrey(signal) }
}

test("M2 journey, 2 of 3: Auto ISO lands the frame's average on 18%; False colour on the 18% grey ball's lit face; the 2.39:1 guide", async ({ page }) => {
  const built = await buildScene(page)
  built.errors.phase('lens')
  const g = await lensOnTheCube(page)

  // Auto ISO. What the app promises (the button's help text): it meters this camera's view once (the covered pixels of the gate, before
  // depth of field) and sets the ISO so the average lands on 18% grey, holding aperture, shutter and ND. Not that any one surface does.
  built.errors.phase('Auto')
  const camera = await autoIso(page)
  expect({ ...camera, iso: g.camera.iso }).toEqual(g.camera) // only the ISO changed
  await expect(note(page)).toHaveText('') // in range: not clamped
  const average = (await hook(page, 'meterAverage', 'camera'))!
  const averageStops = Math.log2((average * cameraExposureScale(ev100Of(camera))) / 0.18)
  // Within the sixth of a stop a real third-stop ISO leaves (live-fields design, rule 3), and 0.1 stop of measurement.
  expect(Math.abs(averageStops), `the metered average ${average} nits at EV100 ${ev100Of(camera)}`).toBeLessThan(1 / 6 + 0.1)

  // False colour on: the ball's lit face shows the colour its signal calls for (the shader's band lookup, read from the screen).
  built.errors.phase('false colour')
  await setFalseColour(page, true)
  await expect(page.getByRole('region', { name: 'False colour legend' })).toBeVisible()
  const afterAuto = await ballReading(page, g)
  expect(afterAuto.clipped).toBe(false)
  expect(near(afterAuto.shown, shownFor(afterAuto.signal), 1), `ball shows ${afterAuto.shown} for a signal of ${afterAuto.signal}%`).toBe(true)
  measured(
    'Auto ISO',
    `ISO 800 -> ${camera.iso.toFixed(1)} at f/2, 180 degrees, 24 fps, ND 3: metered average ${average.toFixed(3)} nits, ${averageStops.toFixed(3)} stops from 18%; ball's lit face: signal ${afterAuto.signal.toFixed(2)}%, ${afterAuto.stops >= 0 ? '+' : ''}${afterAuto.stops.toFixed(2)} stops from 18% grey, ${bandName(afterAuto.signal)}`,
  )
  // Finding (reported to the controller): Auto puts the frame's average on 18%, not any one surface. This frame is mostly floor lit at a
  // grazing angle, plus the two cubes' bright 80% faces; its average does not land where the ball's face is, so after Auto alone the ball
  // is not green (measured: about half a stop under, between the teal and green bands). Then exposing for the ball as a cinematographer
  // would with false colour: the ISO moved by the ball's offset (read from its signal), typed into the inspector.
  if (bandName(afterAuto.signal) !== 'green') {
    measured('finding', `after Auto the 18% grey ball's lit face is ${afterAuto.stops.toFixed(2)} stops from 18% grey (${bandName(afterAuto.signal)}), not green: Auto meters the whole frame`)
    await selectNode(page, 'Camera 1')
    await fill(page, 'ISO', (camera.iso * 2 ** -afterAuto.stops).toFixed(2))
    await expect.poll(async () => Math.abs(Math.log2(((await cameraNow(page))?.iso ?? NaN) / (camera.iso * 2 ** -afterAuto.stops))), { timeout: 15_000 }).toBeLessThan(0.001)
    await deselect(page)
    await settled(page)
  }
  const ball = await ballReading(page, g)
  measured('ball exposed for', `signal ${ball.signal.toFixed(2)}%, shown ${ball.shown}`)
  // Green: 18% grey's 40.9% (within the tolerance of the 18% grey test in e2e/monitoring.spec.ts), and the green band's colour on screen.
  expect(Math.abs(ball.signal - 40.9), `ball signal ${ball.signal}%`).toBeLessThanOrEqual(0.7)
  expect(ball.clipped).toBe(false)
  expect(near(ball.shown, bytes(FALSE_COLOUR_BANDS.find((b) => b.name === 'green')!.rgb), 1), `ball shows ${ball.shown}`).toBe(true)

  // The 2.39:1 guide: its rectangle is deliveryFrame's for the sensor, in the gate, within 1 px.
  built.errors.phase('guide')
  await chooseGuide(page, '2.39:1')
  const gate = (await viewRects(page)).gate!
  const f = deliveryFrame(g.camera.sensorWidth, g.camera.sensorHeight, '2.39:1')
  const want = { x: gate.x + f.x * gate.width, y: gate.y + f.y * gate.height, width: f.width * gate.width, height: f.height * gate.height }
  const shown = (await page.getByTestId('frame-guide-delivery').boundingBox())!
  measured('2.39:1 guide', `gate ${JSON.stringify(gate)}; guide ${JSON.stringify(shown)}; deliveryFrame ${JSON.stringify(want)}`)
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(shown[k] - want[k]), `guide ${k}: ${shown[k]} against ${want[k]}`).toBeLessThanOrEqual(1)
  expect(want.width / want.height).toBeCloseTo(2.39, 2)
  expect(built.errors.errors).toEqual([])
})

/** Brightness (Rec. 709 weights on the displayed values, 0..255) over a page rectangle, from a real screenshot: its lowest and highest. */
async function brightnessRange(page: Page, r: PageRect): Promise<{ min: number; max: number }> {
  await settled(page)
  const clip = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
  const base64 = (await page.screenshot({ clip, style: SCENE_ONLY })).toString('base64')
  // Decoded and reduced in the page: only the two numbers come back.
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let min = 255
    let max = 0
    for (let i = 0; i < d.length; i += 4) {
      const v = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
      if (v < min) min = v
      if (v > max) max = v
    }
    return { min, max }
  }, base64)
}

/** Not blank: the view shows a picture, not one flat colour (its brightness spans at least 60 of 255). */
async function expectNotBlank(page: Page, r: PageRect, label: string) {
  const b = await brightnessRange(page, r)
  expect(b.max - b.min, `${label}: brightness ${b.min.toFixed(0)} to ${b.max.toFixed(0)}`).toBeGreaterThan(60)
}

/** The inspector's values for the camera, as shown. */
async function cameraFields(page: Page): Promise<Record<string, string>> {
  await selectNode(page, 'Camera 1')
  const out: Record<string, string> = {}
  for (const label of ['Focal length value', 'Aperture', 'Focus distance value', 'ISO', 'Shutter angle', 'Frame rate', 'ND value', 'Frame guide', 'Sensor', 'Position X', 'Position Y', 'Position Z', 'Rotation X', 'Rotation Y', 'Rotation Z']) {
    out[label] = await field(page, label).inputValue()
  }
  return out
}

test('M2 journey, 3 of 3: a reload restores the camera, its lens and exposure, the active camera and the scene; the layout returns to the editor view; both views draw the same picture again', async ({ page }) => {
  const built = await buildScene(page)
  built.errors.phase('lens')
  const g = await lensOnTheCube(page)
  built.errors.phase('Auto')
  const camera = await autoIso(page)
  built.errors.phase('guide')
  await chooseGuide(page, '2.39:1')
  await setFalseColour(page, true)

  // Before the reload: what is stored (everything the journey set), what the inspector shows, and the camera view's signal at the cube's
  // face and the ball's lit face.
  built.errors.phase('before reload')
  await expect.poll(async () => (await cameraNow(page))?.frameGuide, { timeout: 15_000 }).toBe('2.39:1')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 })
  const before = (await storedScene(page))!
  expect(before.activeCameraId).toBe(built.camera)
  expect(before.nodes[built.camera]).toMatchObject({ kind: 'camera', focalLength: 50, fNumber: 2, focusDistance: g.camera.focusDistance, iso: camera.iso, shutterAngle: 180, frameRate: 24, ndStops: 3, frameGuide: '2.39:1' })
  expect(Object.values(before.nodes).map((n) => n.name).sort()).toEqual(['Camera 1', 'Far cube', 'Fresnel spot 1', 'Grey ball 1', 'cube'])
  const fields = await cameraFields(page)
  await deselect(page)
  await settled(page)
  const probes = [g.cubeFace, g.ballLitPoint, g.farFace]
  const signals: number[] = []
  for (const w of probes) signals.push((await hook(page, 'cameraSignalAt', await inGate(page, w)))!.signal)

  built.errors.phase('reload')
  await page.reload()
  await expect(field(page, 'Import model')).toBeEnabled()
  built.errors.phase('after reload')

  // Stored: the nodes (the camera's transform, lens and exposure among them) and the active camera, exactly as before.
  built.errors.phase('after reload: stored')
  const after = (await storedScene(page))!
  expect(after.nodes).toEqual(before.nodes)
  expect(after.activeCameraId).toBe(built.camera)
  // The inspector shows them again; the hierarchy marks the active camera.
  expect(await cameraFields(page)).toEqual(fields)
  expect(fields).toMatchObject({ 'Focal length value': '50', Aperture: '2', ISO: String(Math.round(camera.iso)), 'Frame guide': '2.39:1' })
  await expect((await openObjects(page)).getByRole('treeitem', { name: 'Camera 1', exact: true }).getByRole('img', { name: 'Active camera' })).toBeVisible()
  await closeObjects(page)
  await deselect(page)

  built.errors.phase('after reload: layout')
  // The layout and false colour are editor state, not saved: the editor view alone, false colour off.
  await expect.poll(() => isOn(page, 'Editor view')).toBe(true)
  await expect.poll(() => isOn(page, 'False colour')).toBe(false)
  await settled(page)
  const editorOnly = await viewRects(page)
  expect(editorOnly.camera).toBeNull()
  await expectNotBlank(page, editorOnly.editor!, 'editor view after the reload')

  built.errors.phase('after reload: split')
  // In split both views draw; the camera view's picture is the one before the reload (the signal at the same three points).
  await chooseLayout(page, 'Split view', 20_000)
  await settled(page)
  const split = await viewRects(page)
  await expectNotBlank(page, split.editor!, 'editor view in split')
  await expectNotBlank(page, split.gate!, 'camera view in split')
  const again: number[] = []
  for (const w of probes) again.push((await hook(page, 'cameraSignalAt', await inGate(page, w)))!.signal)
  measured('signals at the cube, the ball and the far cube', `before the reload ${signals.map((s) => s.toFixed(2)).join(', ')}%; after ${again.map((s) => s.toFixed(2)).join(', ')}%`)
  again.forEach((s, i) => expect(Math.abs(s - signals[i]!), `probe ${i}`).toBeLessThanOrEqual(0.5))
  expect(built.errors.errors).toEqual([])
})

// ---- A defect the journey found (ruling R9-1: fixed) ----

/** The share of a page rectangle's pixels within `tolerance` (per channel) of `rgb`, from a real screenshot, reduced in the page. */
async function colourShare(page: Page, r: PageRect, rgb: Rgb, tolerance = 24): Promise<number> {
  await settled(page)
  const clip = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
  const base64 = (await page.screenshot({ clip, style: SCENE_ONLY })).toString('base64')
  return page.evaluate(
    async ([b64, want, tol]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64 as string}`)).blob())
      const c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(bmp, 0, 0)
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      const w = want as number[]
      let n = 0
      for (let i = 0; i < d.length; i += 4) if ([0, 1, 2].every((k) => Math.abs(d[i + k]! - w[k]!) <= (tol as number))) n++
      return n / (d.length / 4)
    },
    [base64, rgb, tolerance] as const,
  )
}

/** The active camera's helper colour (ACTIVE_CAMERA_COLOUR in src/engine/CameraObject.tsx). */
const ACTIVE_CAMERA_RGB: Rgb = [0xff, 0xb0, 0x2e]

test('after Set from view, the camera\'s own body does not cover the editor view in split; it comes back once the view orbits away', async ({ page }) => {
  // Found by the journey (screenshot in the Task 9 report): Set from view puts the camera exactly where the editor camera is, so the editor
  // view looked out from inside the camera's helper body, and its lens barrel, in the active camera's orange, filled 50-64% of the editor
  // view. Ruling R9-1: a camera's helper is not drawn in the editor view while the editor camera is inside its pick volume plus 0.3 m
  // (src/engine/cameraHelpers.ts); it stays selectable in the hierarchy.
  const errors = watchErrors(page)
  await freshScene(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Camera')
  await expect.poll(() => selectedName(page)).toBe('Camera 1')
  await chooseLayout(page, 'Split view', 20_000)
  const before = await colourShare(page, (await viewRects(page)).editor!, ACTIVE_CAMERA_RGB)
  await press(page, 'Set from view')
  await expect.poll(async () => (await cameraNow(page))?.transform.position.x ?? 0, { timeout: 15_000 }).toBeCloseTo((await hook(page, 'editorCamera')).position.x, 3)
  await deselect(page)
  const after = await colourShare(page, (await viewRects(page)).editor!, ACTIVE_CAMERA_RGB)
  measured('editor view in the active camera\'s colour', `${(before * 100).toFixed(1)}% before Set from view, ${(after * 100).toFixed(1)}% after`)
  expect(after, 'share of the editor view covered by the camera body after Set from view').toBeLessThan(0.05)
  expect((await hook(page, 'viewStats')).camerasHiddenAroundEditor).toBe(1)
  // Still selectable from the hierarchy.
  await selectNode(page, 'Camera 1')
  await expect.poll(() => selectedName(page)).toBe('Camera 1')
  await deselect(page)
  // Orbiting the editor view away (a drag across the editor view) leaves the helper's volume: it is drawn again.
  const editor = (await viewRects(page)).editor!
  const from = { x: editor.x + editor.width * 0.3, y: editor.y + editor.height * 0.7 }
  const drag = await holdDrag(page, from)
  for (let i = 1; i <= 8; i++) await drag.moveTo({ x: from.x + (editor.width * 0.4 * i) / 8, y: from.y })
  await drag.release()
  await settled(page)
  const eye = (await hook(page, 'editorCamera')).position
  const cam = (await cameraNow(page))!.transform.position
  measured('editor camera from the camera after the orbit', `${length(sub(eye, cam)).toFixed(2)} m`)
  expect(length(sub(eye, cam)), 'the orbit moved the editor camera well away from the camera').toBeGreaterThan(1)
  expect((await hook(page, 'viewStats')).camerasHiddenAroundEditor).toBe(0)
  expect(errors.errors).toEqual([])
})
