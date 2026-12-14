import { activate, expect, fill, freshNewLayout, luminanceAtWorld, openSceneDocument, press, readStoredScene, releaseSelectedAim, requireFloatTargets, selectedName, selectNode, settled, test } from './helpers.js'

// Soft boxes fitted to a lamp (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md). Task 5: a grid's angular
// cut-off in the area light's shader (src/engine/areaLightMask.ts), as the meter reads it.

const ONE = { x: 1, y: 1, z: 1 }
/** Turns the lamp's -Z (the way it shines) to world -Y: straight down. Its face's width stays along world X, its height along world Z. */
const AIMED_DOWN = { x: -Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }

/** A monolight 2 m above the floor's centre, aimed straight down, fitted with a Large soft box (90 x 120 cm) and `box`'s changes. */
function boxedLamp(box: Record<string, unknown>) {
  return {
    id: 'box', kind: 'light', name: 'Large soft box 1', parentId: null, transform: { position: { x: 0, y: 2, z: 0 }, rotation: AIMED_DOWN, scale: ONE }, visible: true,
    lightType: 'mono', enabled: true, colorKelvin: 5600, intensity: 20000, coneDeg: 55, penumbra: 0.4, width: 1, height: 1, gel: { kind: 'none' }, castShadow: true, shadowMapSize: 1024, target: null,
    modifier: {
      kind: 'softbox', enabled: true, shape: 'rectangle', widthCm: 90, heightCm: 120, depthCm: 45, keepAspect: false, frontDiffusion: true, innerDiffusion: true, diffusionStrength: 1,
      interior: 'silver', reflectiveEfficiency: 0.9, grid: false, gridDeg: 40, spillControl: 1, rollDeg: 0, showBody: false, ...box,
    },
  }
}

/** The lamp alone over the grey floor: no environment light and no bounce, so the floor shows the box's direct light only (and `extra`'s nodes). */
function scene(title: string, box: Record<string, unknown>, extra: Record<string, unknown>[] = []) {
  const lamp = boxedLamp(box)
  const nodes = [lamp, ...extra] as { id: string }[]
  return {
    version: 10,
    metadata: { title, author: '', created: 1, modified: 1 },
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    nodeOrder: nodes.map((n) => n.id),
    shots: {},
    shotOrder: [],
    assets: {},
    environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 9.5 },
    activeCameraId: null,
    bounds: { width: 20, depth: 20, height: 8 },
    bounce: false,
  }
}

const ON_AXIS = { x: 0, y: 0, z: 0 }
/** 30° off the box's axis from 2 m, along the face's height (1.2 m): the face's nearest edge is 15.5° off its normal from here. */
const OFF_AXIS = { x: 0, y: 0, z: 2 * Math.tan(Math.PI / 6) }

/** The floor's luminance on and 30° off the box's axis, with the box as `box` changes it. */
async function floorUnder(page: import('@playwright/test').Page, title: string, box: Record<string, unknown>): Promise<{ on: number; off: number }> {
  await openSceneDocument(page, scene(title, box))
  await settled(page)
  const on = await luminanceAtWorld(page, ON_AXIS)
  requireFloatTargets(on === null)
  const off = (await luminanceAtWorld(page, OFF_AXIS)) as number
  return { on: on as number, off }
}

test('a 20° grid darkens the floor outside its cut-off by the spill setting', async ({ page }) => {
  test.setTimeout(120_000)
  const plain = await floorUnder(page, 'No grid', {})
  console.log('soft box without a grid, 30° off / on axis:', plain.off / plain.on, plain)
  expect(plain.on).toBeGreaterThan(0)
  // A wide face's falloff 30° off its axis on the floor: about cos⁴ (0.56) for a small source, a little more for a large one.
  expect(plain.off / plain.on).toBeGreaterThan(0.4)
  expect(plain.off / plain.on).toBeLessThan(0.8)

  // A 20° grid at full spill control: beyond 14° from every part of the face (its cut-off and soft edge), nothing gets through.
  const gridded = await floorUnder(page, 'Grid 20', { grid: true, gridDeg: 20, spillControl: 1 })
  console.log('20° grid, spill control 100%, 30° off / on axis:', gridded.off / gridded.on, gridded)
  expect(gridded.on).toBeGreaterThan(0)
  expect(gridded.off).toBeLessThan(0.02 * gridded.on)

  // At half spill the grid lets half of what is beyond its cut-off through: the whole face is beyond it from 30° off, so the meter reads
  // half the plain box there. The proxy spot (narrowed to the cut-off) gives nothing there; the area light carries all of it (ruling R14).
  const half = await floorUnder(page, 'Grid 20 spill 50', { grid: true, gridDeg: 20, spillControl: 0.5 })
  console.log('20° grid, spill control 50%, 30° off: against no grid', half.off / plain.off, half)
  expect(half.off / plain.off).toBeGreaterThan(0.4)
  expect(half.off / plain.off).toBeLessThan(0.6)

  // At spill control 0 the grid lets everything through: the floor is lit as without a grid (within 5%).
  const open = await floorUnder(page, 'Grid 20 spill 0', { grid: true, gridDeg: 20, spillControl: 0 })
  console.log('20° grid, spill control 0%, 30° off / on axis:', open.off / open.on, open)
  expect(Math.abs(open.on / plain.on - 1)).toBeLessThan(0.05)
  expect(Math.abs(open.off / plain.off - 1)).toBeLessThan(0.05)
})

/** The 18% floor is a perfectly matte surface (docs/known-limitations.md): lit by E lux its luminance is 0.18 E / pi (as e2e/environment.spec.ts). */
const floorNits = (lux: number) => (0.18 * lux) / Math.PI
const UP = { x: 0, y: 1, z: 0 }

/** The meter's lux on the floor (a meter laid flat, facing up) at `world` from the lamp 'box' alone, as it stands now (needs `/?e2e`). */
async function meterOnFloor(page: import('@playwright/test').Page, world: { x: number; y: number; z: number }): Promise<number> {
  return page.evaluate(
    ([w, n]) => (window as unknown as { __lightStudioE2E: { meterLuxAt(id: string, w: unknown, n?: unknown): number | null } }).__lightStudioE2E.meterLuxAt('box', w, n) as number,
    [world, UP] as const,
  )
}

test('the picture agrees with the meter for a boxed lamp: on its axis within 0.15 stop, 30° off within 0.3 stop', async ({ page }) => {
  test.setTimeout(180_000)
  const cases: [string, Record<string, unknown>][] = [
    ['Large soft box, casting', {}],
    ['30° grid, spill control 100%', { grid: true, gridDeg: 30, spillControl: 1 }],
    ['30° grid, spill control 50%', { grid: true, gridDeg: 30, spillControl: 0.5 }],
  ]
  for (const [title, box] of cases) {
    const floor = await floorUnder(page, title, box)
    const meter = { on: await meterOnFloor(page, ON_AXIS), off: await meterOnFloor(page, OFF_AXIS) }
    const stops = { on: Math.log2(floor.on / floorNits(meter.on)), off: Math.log2(floor.off / floorNits(meter.off)) }
    console.log(`${title}: floor nits`, floor, 'meter lux', meter, 'render vs meter (stops)', stops)
    expect(meter.on, title).toBeGreaterThan(0)
    expect(Math.abs(stops.on), `${title}, on axis`).toBeLessThan(0.15)
    expect(Math.abs(stops.off), `${title}, 30° off`).toBeLessThan(0.3)
  }
})

/** A grey board 60 x 60 cm, 2 cm thick, lying flat with its top `aboveM` above the face (behind it, facing the proxy's apex up the axis). */
const boardBehind = (aboveM: number) => ({
  id: 'board', kind: 'prop', name: 'Board 1', parentId: null, visible: true, shape: 'box', color: '#b8b8b8', surface: 'paint', castShadow: true, receiveShadow: true,
  transform: { position: { x: 0, y: 2 + aboveM - 0.01, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 0.6, y: 0.02, z: 0.6 } },
})

test("nothing behind a gridded box's face takes light from it, and the subject in front is lit as without it (ruling R18)", async ({ page }) => {
  test.setTimeout(120_000)
  // A 20° grid's proxy spot stands at its virtual apex, 2.35 m behind the face (above it here): a board 0.3 m behind the face, its top
  // facing the apex, is inside the spot's cone. The face is the aperture: the board gets nothing from the lamp.
  const GRID = { grid: true, gridDeg: 20, spillControl: 1 }
  const TOP = { x: 0, y: 2.3, z: 0 }
  await openSceneDocument(page, scene('Board behind the box', GRID, [boardBehind(0.3)]))
  await settled(page)
  const floor = await luminanceAtWorld(page, ON_AXIS)
  requireFloatTargets(floor === null)
  const board = (await luminanceAtWorld(page, TOP)) as number
  const off = scene('Board, the lamp off', GRID, [boardBehind(0.3)])
  const offNodes: Record<string, unknown> = off.nodes
  offNodes.box = { ...boxedLamp(GRID), enabled: false }
  await openSceneDocument(page, off)
  await settled(page)
  const dark = (await luminanceAtWorld(page, TOP)) as number
  const alone = await floorUnder(page, 'No board', GRID)
  console.log('board 0.3 m behind a 20° grid: board, board with the lamp off, floor with the board, floor without it', { board, dark, floor, alone: alone.on })
  expect(floor as number).toBeGreaterThan(0)
  // The board reads as with the lamp off (no environment: about 0), against the floor's light.
  expect(Math.abs(board - dark)).toBeLessThan(0.002 * (floor as number))
  // The subject in front of the face is lit as without the board (the board, behind the face, casts no shadow on it either).
  expect(Math.abs((floor as number) / alone.on - 1)).toBeLessThan(0.02)
})

// ---- Task 6: soft shadows sized by the source (PCSS, src/engine/pcss.ts) ----

type V3 = { x: number; y: number; z: number }

/** The rotation that turns a lamp's -Z (the way it shines) from `at` toward `target` (yaw about Y, then pitch), as e2e/bounce.spec.ts aims a spot. */
function aimedFrom(at: V3, target: V3) {
  const dx = target.x - at.x
  const dy = target.y - at.y
  const dz = target.z - at.z
  const yaw = Math.atan2(-dx, -dz)
  const pitch = Math.atan2(dy, Math.hypot(dx, dz))
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)]
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp }
}

/** The subject: a grey cylinder 1.8 m tall and 60 cm across, standing on the floor at the origin (`visible` false: the floor alone). */
const cylinder = (visible = true) => ({
  id: 'cyl', kind: 'prop', name: 'Cylinder 1', parentId: null, visible, shape: 'cylinder', color: '#b8b8b8', surface: 'paint', castShadow: true, receiveShadow: true,
  transform: { position: { x: 0, y: 0.9, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 0.6, y: 1.8, z: 0.6 } },
})

const SUBJECT = { x: 0, y: 0.9, z: 0 }

/** A soft-boxed monolight `distanceM` from the cylinder's axis on -X, its face 1.2 m up, aimed at the cylinder's middle, casting. */
function boxAimedAtSubject(distanceM: number, box: Record<string, unknown>) {
  const at = { x: -distanceM, y: 1.2, z: 0 }
  return { ...boxedLamp(box), transform: { position: at, rotation: aimedFrom(at, SUBJECT), scale: ONE } }
}

/** A scene of `nodes` alone (no environment, no bounce), as `scene` above. */
function sceneOf(title: string, nodes: Record<string, unknown>[]) {
  return { ...scene(title, {}), nodes: Object.fromEntries(nodes.map((n) => [(n as { id: string }).id, n])), nodeOrder: nodes.map((n) => (n as { id: string }).id) }
}

/** Floor luminance at points (x, z) along a line, read in one go once the picture has settled. */
async function floorAlong(page: import('@playwright/test').Page, points: { x: number; z: number }[]): Promise<number[]> {
  await settled(page)
  const first = await luminanceAtWorld(page, { x: points[0]!.x, y: 0.001, z: points[0]!.z })
  requireFloatTargets(first === null)
  return page.evaluate((pts) => {
    const hook = (window as unknown as { __lightStudioE2E: { luminanceAtWorld(w: unknown): number | null } }).__lightStudioE2E
    return pts.map((p) => hook.luminanceAtWorld({ x: p.x, y: 0.001, z: p.z }) ?? Number.NaN)
  }, points)
}

/**
 * The cylinder's shadow on the floor along `points`, as the share of the light the floor gets without the cylinder (so the floor's own
 * fall-off across the line does not count): the scene of `nodes` (which must hold the cylinder) against the same scene without it.
 */
async function shadowAlong(page: import('@playwright/test').Page, title: string, nodes: Record<string, unknown>[], points: { x: number; z: number }[], subject = cylinder): Promise<number[]> {
  const withNodes = (visible: boolean) => nodes.map((n) => ((n as { id: string }).id === 'cyl' ? subject(visible) : n))
  await openSceneDocument(page, sceneOf(`${title}, no subject`, withNodes(false)))
  const open = await floorAlong(page, points)
  await openSceneDocument(page, sceneOf(title, withNodes(true)))
  const shaded = await floorAlong(page, points)
  return shaded.map((v, i) => v / open[i]!)
}

/** The edge's 10–90% width (metres): how far the readings between 10% and 90% of the way from the darkest to the brightest span. */
function edgeWidth(v: number[], stepM: number): number {
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  return v.filter((x) => x > lo + 0.1 * (hi - lo) && x < lo + 0.9 * (hi - lo)).length * stepM
}

/** Points across the side edge of the cylinder's shadow, 62 cm behind its axis (32 cm behind its back), from its middle outward: every 2 cm. */
const STEP = 0.02
const ACROSS = Array.from({ length: 66 }, (_, i) => ({ x: 0.62, z: i * STEP }))
/**
 * Points across the same edge near the cylinder's foot, 5 cm behind its axis, from just outside its side outward: every 5 mm. (A penumbra
 * grows from nothing at the points where the silhouette touches the floor, on the plane of the axis, as the distance behind that plane.)
 */
const FOOT_STEP = 0.005
const AT_FOOT = Array.from({ length: 61 }, (_, i) => ({ x: 0.05, z: 0.297 + i * FOOT_STEP }))

test('a bigger or closer soft box softens a shadow; less diffusion hardens it; contact stays sharp', async ({ page }) => {
  test.setTimeout(360_000)
  const width = async (title: string, distanceM: number, box: Record<string, unknown>, points = ACROSS, step = STEP) => {
    const v = await shadowAlong(page, title, [boxAimedAtSubject(distanceM, box), cylinder()], points)
    const w = edgeWidth(v, step)
    console.log(`${title}: edge 10–90% ${w.toFixed(3)} m; shadow`, v.map((x) => x.toFixed(2)).join(' '))
    return { w, v }
  }
  // Size: a 60 x 60 cm box against a 180 x 180 cm one, both 2 m away. The penumbra grows with the source (3 times as wide, physically).
  const small = await width('60 x 60 at 2 m', 2, { widthCm: 60, heightCm: 60 })
  const big = await width('180 x 180 at 2 m', 2, { widthCm: 180, heightCm: 180 })
  expect(Math.min(...small.v)).toBeLessThan(0.8) // there is a shadow
  expect(big.w).toBeGreaterThan(1.5 * small.w)

  // Distance: the Large box (90 x 120) from 3 m and from 1.5 m. Closer, larger as seen from the subject: softer.
  const far = await width('Large at 3 m', 3, {})
  const near = await width('Large at 1.5 m', 1.5, {})
  expect(near.w).toBeGreaterThan(far.w)

  // Diffusion off (strength 0): the face shrinks to its hot spot (a quarter of its area for a silver box): harder.
  const large = await width('Large at 2 m', 2, {})
  const bare = await width('Large at 2 m, diffusion 0', 2, { diffusionStrength: 0 })
  expect(bare.w).toBeLessThan(large.w)

  // Contact: near the cylinder's foot (about 10 cm behind the plane of its silhouette, its tangent points 4.5 cm before its axis) the 60 x 60
  // box's edge is sharp (physically 3 cm wide, 10–90% about 2 cm), where 57 cm further back it is several times wider.
  const foot = await width('60 x 60 at 2 m, near the foot', 2, { widthCm: 60, heightCm: 60 }, AT_FOOT, FOOT_STEP)
  expect(Math.min(...foot.v)).toBeLessThan(0.8) // the edge is on the line
  expect(foot.w).toBeGreaterThan(0)
  expect(foot.w).toBeLessThan(0.03)
  expect(small.w).toBeGreaterThan(2.5 * foot.w)
})

test("a strip's shadow is as soft as its narrow side across it, and as its long side along it (R19)", async ({ page }) => {
  test.setTimeout(240_000)
  const width = async (title: string, box: Record<string, unknown>) => {
    const v = await shadowAlong(page, title, [boxAimedAtSubject(2, box), cylinder()], ACROSS)
    const w = edgeWidth(v, STEP)
    console.log(`${title}: edge 10–90% ${w.toFixed(3)} m; shadow`, v.map((x) => x.toFixed(2)).join(' '))
    return { w, v }
  }
  // The cylinder's side edge on the floor runs away from the lamp; across it (along the line) the penumbra is the face's horizontal side's.
  // A 30 x 120 cm strip standing upright (its 30 cm side horizontal) against a 120 x 120 cm square, both 2 m away: physically 4 times
  // narrower; a single disc of the larger side made them the same.
  const upright = await width('Strip 30 x 120 upright at 2 m', { shape: 'strip', widthCm: 30, heightCm: 120 })
  const square = await width('Square 120 x 120 at 2 m', { shape: 'square', widthCm: 120, heightCm: 120 })
  expect(Math.min(...upright.v)).toBeLessThan(0.8) // there is a shadow
  expect(upright.w).toBeGreaterThan(0)
  expect(upright.w).toBeLessThan(0.5 * square.w)
  // The same strip rolled a quarter turn, lying flat (its 120 cm side horizontal): the edge is as wide as along the square's.
  const lying = await width('Strip 30 x 120 rolled 90° at 2 m', { shape: 'strip', widthCm: 30, heightCm: 120, rollDeg: 90 })
  expect(lying.w).toBeGreaterThan(2 * upright.w)
})

/** A Fresnel 3.5 m from the cylinder on -X, 1.9 m up, aimed at it, with a narrow beam that a 4 x 4 ft frame 2 m in front of it takes whole. */
const FRESNEL_AT = { x: -3.5, y: 1.9, z: 0 }
const FRESNEL = {
  id: 'key', kind: 'light', name: 'Fresnel spot 1', parentId: null, transform: { position: FRESNEL_AT, rotation: aimedFrom(FRESNEL_AT, { x: 0, y: 1.9, z: 0 }), scale: ONE }, visible: true,
  lightType: 'spot', enabled: true, colorKelvin: 3200, intensity: 15000, coneDeg: 20, penumbra: 0.2, width: 1, height: 1, gel: { kind: 'none' }, castShadow: true, shadowMapSize: 1024, target: null, modifier: null,
}
/**
 * The frame test's subject: a grey board 2 m wide, 10 cm thick and 1.8 m tall standing across the light at the origin, so its shadow keeps a
 * core between its side edges' penumbrae even under a 12 x 12 ft frame (a cylinder's would be all penumbra).
 */
const wideBoard = (visible = true) => ({ ...cylinder(visible), shape: 'box', transform: { ...cylinder(visible).transform, scale: { x: 0.1, y: 1.8, z: 2 } } })
/** Points across the side edge of the board's shadow, 62 cm behind it: every 2 cm. */
const ACROSS_BOARD = Array.from({ length: 101 }, (_, i) => ({ x: 0.62, z: 0.6 + i * STEP }))

/** A full-grid diffusion frame of `size` 1.5 m in front of the subject, facing the Fresnel, its centre 1.9 m up. */
function frameOf(size: string) {
  const at = { x: -1.5, y: 1.9, z: 0 }
  return { id: 'f', kind: 'frame', name: 'Diffusion frame 1', parentId: null, transform: { position: at, rotation: aimedFrom(at, FRESNEL_AT), scale: ONE }, visible: true, size, material: 'full', target: FRESNEL_AT }
}

test("a diffusion frame's shadow softens with its size (no 4° cap)", async ({ page }) => {
  test.setTimeout(240_000)
  const width = async (size: string) => {
    const v = await shadowAlong(page, `Frame ${size}`, [FRESNEL, frameOf(size), wideBoard()], ACROSS_BOARD, wideBoard)
    const w = edgeWidth(v, STEP)
    console.log(`frame ${size}: edge 10–90% ${w.toFixed(3)} m; shadow`, v.map((x) => x.toFixed(2)).join(' '))
    return { w, v }
  }
  const small = await width('4x4')
  const large = await width('12x12')
  expect(Math.min(...small.v)).toBeLessThan(0.8)
  // The frames' sides are 1.22 m and 3.66 m, the board 1.5 m from the cloth, the line 0.62 m behind it: physically penumbrae about 0.5 m
  // and 1.5 m wide (10–90% of a disc that size: about 0.35 m and 1 m). The old fixed blur (at most 8 texels, about 4°) could not pass
  // 0.25 m and 0.75 m; PCSS is not capped below the tier's filter (48 texels of the frame's 256 map at High, about 1.9 m here).
  expect(small.w).toBeGreaterThan(0.25)
  expect(large.w).toBeGreaterThan(0.75)
  expect(large.w).toBeGreaterThan(2.2 * small.w)
})

// ---- Task 9: the journey and an old scene ----

const modifierGroup = (page: import('@playwright/test').Page) => page.getByRole('group', { name: 'Modifier', exact: true })
const TARGET = { x: 0, y: 0, z: 0 }

type StoredBox = { nodes: Record<string, { name: string; modifier: Record<string, unknown> | null; lightType: string }> }
async function storedBox(page: import('@playwright/test').Page): Promise<Record<string, unknown> | null> {
  try {
    const doc = JSON.parse(await readStoredScene(page)) as StoredBox
    return Object.values(doc.nodes).find((n) => n.name === 'Large soft box 1')?.modifier ?? null
  } catch {
    return null
  }
}

test('journey: add a Large soft box, set a strip with a 30° grid, reload, it is all still there and meters the same', async ({ page }) => {
  test.setTimeout(180_000)
  await freshNewLayout(page)
  await press(page, 'Add')
  await press(page, 'Large soft box')
  await expect.poll(() => selectedName(page)).toBe('Large soft box 1')
  await releaseSelectedAim(page) // it arrives aimed (aim-lock design): freed to be turned
  await fill(page, 'Rotation X', '-90') // faces down at the floor's centre, 2 m below
  const box = modifierGroup(page)
  await activate(page, box.getByRole('button', { name: 'Strip', exact: true }))
  await expect(box.getByRole('button', { name: 'Strip', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await activate(page, box.getByLabel('Honeycomb grid', { exact: true }))
  await activate(page, box.getByRole('button', { name: '30°', exact: true }))
  await expect(box.getByRole('button', { name: '30°', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const lumens = await page.getByLabel('Output (lumens) value', { exact: true }).inputValue()
  // Aimed again, now straight down at the floor below (the drawer's Aim: a target ahead, held in the bounds): the inspector reads At target.
  await activate(page, page.getByRole('button', { name: 'Aim', exact: true }))
  const atTarget = page.getByLabel('At target', { exact: true })
  await expect(atTarget).toBeVisible()
  const readingBefore = (await atTarget.textContent())!.trim()
  expect(readingBefore).toMatch(/lux/)
  await settled(page)
  const before = await luminanceAtWorld(page, TARGET)
  requireFloatTargets(before === null)
  expect(before as number).toBeGreaterThan(0)

  await expect.poll(async () => (await storedBox(page)) ?? {}, { timeout: 15_000 }).toMatchObject({ shape: 'strip', grid: true, gridDeg: 30 })
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await selectNode(page, 'Large soft box 1')
  await expect(box.getByRole('button', { name: 'Strip', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(box.getByLabel('Honeycomb grid', { exact: true })).toBeChecked()
  await expect(box.getByRole('button', { name: '30°', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Output (lumens) value', { exact: true })).toHaveValue(lumens)
  await expect(page.getByLabel('At target', { exact: true })).toHaveText(readingBefore)
  await settled(page)
  const after = (await luminanceAtWorld(page, TARGET)) as number
  console.log('Target reading before / after reload:', readingBefore, before, after)
  expect(Math.abs(after / (before as number) - 1)).toBeLessThan(0.01)
})

test('Remove then Undo brings back the same box with its settings', async ({ page }) => {
  await freshNewLayout(page)
  await press(page, 'Add')
  await press(page, 'Large soft box')
  await expect.poll(() => selectedName(page)).toBe('Large soft box 1')
  await fill(page, 'Width (cm) value', '70')
  await expect.poll(async () => (await storedBox(page)) ?? {}, { timeout: 15_000 }).toMatchObject({ widthCm: 70 })
  const box = modifierGroup(page)
  await activate(page, box.getByRole('button', { name: 'Remove', exact: true }))
  await expect(page.getByText('Removed the soft box from Large soft box 1')).toBeVisible()
  await expect(box.getByRole('button', { name: 'Add modifier', exact: true })).toBeVisible()
  await press(page, 'Undo')
  await expect(box.getByRole('button', { name: 'Remove', exact: true })).toBeVisible()
  await expect(page.getByLabel('Width (cm) value', { exact: true })).toHaveValue('70')
  await expect(box.getByLabel('Honeycomb grid', { exact: true })).not.toBeChecked()
})

/** A version 9 document as that version saved it: one light (a `softbox`: 0.9 x 1.2 m, 15000 lm, castShadow false) 2 m above the floor, facing down. */
function v9Scene(light: Record<string, unknown>) {
  return {
    version: 9,
    metadata: { title: 'Old soft box', author: '', created: 1, modified: 1 },
    nodes: { box: light },
    nodeOrder: ['box'],
    shots: {},
    shotOrder: [],
    assets: {},
    environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 9.5 },
    activeCameraId: null,
    bounds: { width: 20, depth: 20, height: 8 },
    bounce: false,
  }
}
const oldLight = (lightType: string) => ({
  id: 'box', kind: 'light', name: 'Large soft box 1', parentId: null, transform: { position: { x: 0, y: 2, z: 0 }, rotation: AIMED_DOWN, scale: ONE }, visible: true,
  lightType, enabled: true, colorKelvin: 5600, intensity: 15000, coneDeg: 55, penumbra: 0.4, width: 0.9, height: 1.2, gel: { kind: 'none' }, castShadow: false, shadowMapSize: 1024, target: null,
})

test('an old (version 9) scene with a soft box opens as a monolight with a box and the same Target reading', async ({ page }) => {
  test.setTimeout(120_000)
  await openSceneDocument(page, v9Scene(oldLight('softbox')))
  await selectNode(page, 'Large soft box 1')
  // A monolight with the 90 x 120 cm box fitted, its body not drawn.
  const box = modifierGroup(page)
  await expect(page.getByLabel('Width (cm) value', { exact: true })).toHaveValue('90')
  await expect(page.getByLabel('Height (cm) value', { exact: true })).toHaveValue('120')
  await expect(box.getByLabel('Show box in picture', { exact: true })).not.toBeChecked()
  await settled(page)
  const opened = await luminanceAtWorld(page, TARGET)
  requireFloatTargets(opened === null)

  // The reference, authored by hand: the same lamp as the area light the old soft box was (a panel 0.9 x 1.2 m of the same lumens).
  const byHand = { ...v9Scene({ ...oldLight('panel'), modifier: null }), version: 10 }
  await openSceneDocument(page, byHand)
  await settled(page)
  const reference = (await luminanceAtWorld(page, TARGET)) as number
  console.log('Target reading: converted v9 soft box', opened, 'hand-made panel', reference)
  expect(reference).toBeGreaterThan(0)
  // Within 0.1 stop.
  expect(Math.abs(Math.log2((opened as number) / reference))).toBeLessThan(0.1)
})
