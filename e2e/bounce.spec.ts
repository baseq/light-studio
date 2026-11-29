import { type Page } from '@playwright/test'
import {
  test,
  expect,
  activate,
  addFromAddButton,
  dragWithoutHover,
  fill,
  holdAt,
  framesRenderedDuring,
  luminanceAtWorld,
  openSceneDocument,
  requireFloatTargets,
  savedToStorage,
  readStoredScene,
  sceneNodes,
  settled,
  atQualityTier,
} from './helpers.js'

// M3 Task 5c: approximate one-bounce light. A CPU pass turns lit surfaces (walls, the floor, objects, bounce boards) into a budgeted set of
// area lights; a black board (a flag) cuts light instead.

const ID = { x: 0, y: 0, z: 0, w: 1 }
const ONE = { x: 1, y: 1, z: 1 }
type V = { x: number; y: number; z: number }

/** A grey box 1 m on a side standing on the floor at `at`. */
const box = (id: string, at: V = { x: 0, y: 0.5, z: 0 }) => ({ id, kind: 'prop', name: 'Box 1', parentId: null, transform: { position: at, rotation: ID, scale: ONE }, visible: true, shape: 'box', color: '#808080', surface: 'paint', castShadow: true, receiveShadow: true })

/** A Fresnel (a spot of `coneDeg`) at `at`, aimed at `target` (its rotation is derived from them when the scene opens and the light is next moved; set here directly). */
function spot(id: string, name: string, at: V, target: V, coneDeg = 70, intensity = 15000) {
  const dx = target.x - at.x
  const dy = target.y - at.y
  const dz = target.z - at.z
  const yaw = Math.atan2(-dx, -dz)
  const pitch = Math.atan2(dy, Math.hypot(dx, dz))
  const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)]
  return {
    id, kind: 'light', name, parentId: null, transform: { position: at, rotation: { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp }, scale: ONE }, visible: true,
    lightType: 'spot', enabled: true, colorKelvin: 3200, intensity, coneDeg, penumbra: 0.2, width: 1, height: 1, gel: { kind: 'none' }, castShadow: true, shadowMapSize: 1024, target,
  }
}

const wall = (id: string, start: { x: number; z: number }, end: { x: number; z: number }, height = 2.5) => ({ id, kind: 'wall', name: 'Wall 1', parentId: null, visible: true, start, end, height, thickness: 0.1, color: '#e6e6e6' })

function scene(title: string, nodes: Record<string, unknown>[], bounce = true, environment: Record<string, unknown> = {}) {
  return {
    version: 9,
    metadata: { title, author: '', created: 1, modified: 1 },
    nodes: Object.fromEntries(nodes.map((n) => [(n as { id: string }).id, n])),
    nodeOrder: nodes.map((n) => (n as { id: string }).id),
    shots: {},
    shotOrder: [],
    assets: {},
    environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 9.5, ...environment },
    activeCameraId: null,
    bounds: { width: 20, depth: 20, height: 8 },
    bounce,
  }
}

/** The key: a Fresnel front left and above the box, lighting its front (+Z) and top; its right side (+X), which the editor camera sees, is in shadow. */
const KEY = spot('key', 'Fresnel spot 1', { x: -2, y: 2.5, z: 2 }, { x: 0, y: 0.5, z: 0 })
/** The middle of the box's shadowed side (+X), just in front of it. */
const SHADOW_SIDE = { x: 0.501, y: 0.45, z: 0.05 }

async function shadowSide(page: Page): Promise<number> {
  await settled(page)
  const l = await luminanceAtWorld(page, SHADOW_SIDE)
  requireFloatTargets(l === null)
  return l as number
}

type Source = { id: string; kind: string; lightId: string; luminance: number }
const bounceSources = (page: Page): Promise<Source[]> => page.evaluate(() => (window as unknown as { __lightStudioE2E: { bounceSources(): Source[] } }).__lightStudioE2E.bounceSources())

/** The stored scene's bounce setting, or undefined while it is being written. */
async function storedBounce(page: Page): Promise<unknown> {
  try {
    return JSON.parse(await readStoredScene(page)).bounce
  } catch {
    return undefined
  }
}

/** A room's ambient light: the bundled interior sky at 300 lx, so the shadow side is not black (as on a real set). */
const ROOM = { source: { kind: 'builtin', name: 'interior' }, illuminanceLux: 300, showBackground: false }

test('a white bounce board on the shadow side fills it; switched to a black flag it adds nothing', async ({ page }) => {
  await openSceneDocument(page, scene('Board', [box('box'), KEY], true, ROOM))
  await page.goto('/?e2e&layout=new')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Light', exact: true }))
  // Lit view (one of the Light stage ring's view items).
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await activate(page, page.getByRole('menu', { name: 'Add', exact: true }).getByRole('menuitemcheckbox', { name: 'Lit view', exact: true }))
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { hasEnvironment: boolean } } }).__lightStudioE2E.sceneEnvironment().hasEnvironment), { timeout: 15_000 }).toBe(true)
  const before = await shadowSide(page)
  expect(before).toBeGreaterThan(0)

  // A white board to the right of the box, facing it (and so the light, which reaches it past the box's top).
  await addFromAddButton(page, 'Bounce board')
  const drawer = page.getByRole('complementary', { name: 'Settings', exact: true })
  await expect(drawer.getByRole('button', { name: 'White poly', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await fill(page, 'Position X', '1.6')
  await fill(page, 'Position Y', '0.7')
  await fill(page, 'Position Z', '0.4')
  await fill(page, 'Target X', '0')
  await fill(page, 'Target Y', '0.5')
  await fill(page, 'Target Z', '0')
  await expect.poll(async () => (await bounceSources(page)).some((s) => s.id.endsWith(':panel:key'))).toBe(true)
  const white = await shadowSide(page)
  expect(white / before, `shadow side ${before} -> ${white} nits with a white board`).toBeGreaterThan(1.1)

  // Black: a flag reflects 4%; the side is no brighter than without the board (within 2%: a flag still bounces that little).
  await activate(page, drawer.getByRole('button', { name: 'Black (flag)', exact: true }))
  const black = await shadowSide(page)
  expect(black / before, `shadow side ${before} -> ${black} nits with a black flag`).toBeLessThanOrEqual(1.02)
})

test('a wall beside the box on its shadow side brightens that side with Bounce light on; off, it does not; one undo step', async ({ page }) => {
  // A light wall 1.5 m to the right of the box, running back (it stops short of the editor camera's view of the box).
  await openSceneDocument(page, scene('Wall', [box('box'), KEY, wall('w', { x: 1.5, z: -2 }, { x: 1.5, z: 1.2 })]))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  const on = await shadowSide(page)
  const sources = await bounceSources(page)
  expect(sources.some((s) => s.id.startsWith('w:') && s.lightId === 'key')).toBe(true)

  await activate(page, page.getByRole('button', { name: 'Environment', exact: true }))
  const toggle = page.getByRole('checkbox', { name: 'Bounce light', exact: true })
  await expect(toggle).toBeChecked()
  await expect(page.getByText('Approximate: one bounce, no bounce shadows', { exact: true })).toBeVisible()
  const t = (await toggle.boundingBox())!
  expect(Math.min(t.width, t.height)).toBeGreaterThanOrEqual(44)
  await activate(page, toggle)
  await expect(toggle).not.toBeChecked()
  const off = await shadowSide(page)
  expect(on / Math.max(off, 1e-6), `shadow side ${off} nits off, ${on} on`).toBeGreaterThan(1.1)
  expect(await bounceSources(page)).toEqual([])
  await expect.poll(() => storedBounce(page)).toBe(false)

  await page.keyboard.press('Escape')
  await activate(page, page.getByRole('button', { name: 'Undo', exact: true }))
  await expect.poll(() => storedBounce(page)).toBe(true)
  await savedToStorage(page)
})

test('idle with bounce light on renders no frames', async ({ page }) => {
  await openSceneDocument(page, scene('Idle', [box('box'), KEY, wall('w', { x: 1.5, z: -2 }, { x: 1.5, z: 1.2 })]))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  await settled(page)
  expect((await bounceSources(page)).length).toBeGreaterThan(0)
  expect(await framesRenderedDuring(page, 90)).toBe(0)
})

test('in the plan a board is drawn as its panel with its name, and can be dragged', async ({ page }) => {
  const board = { id: 'b', kind: 'board', name: 'Bounce board 1', parentId: null, transform: { position: { x: 1.6, y: 0.7, z: 0.4 }, rotation: ID, scale: ONE }, visible: true, size: '8x8', surface: 'white', target: null }
  await openSceneDocument(page, scene('Plan', [box('box'), KEY, board]))
  await page.goto('/?e2e&layout=new')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await activate(page, page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name: 'Plan', exact: true }))
  await settled(page)
  // (An SVG line has no area: it is checked as drawn, not as visible.)
  const line = page.getByTestId('board-b')
  await expect(line).toHaveCount(1)
  await expect(page.getByTestId('plan-overlay').getByText('Bounce board 1', { exact: true })).toBeVisible()
  // 8x8 ft: a 2.44 m line along x (it faces north).
  const zoom = await page.evaluate(() => (window as unknown as { __lightStudioE2E: { planZoom(): { metresPerPixel: number } } }).__lightStudioE2E.planZoom().metresPerPixel)
  const x1 = Number(await line.getAttribute('x1'))
  const x2 = Number(await line.getAttribute('x2'))
  expect(Math.abs(x2 - x1) * zoom).toBeCloseTo(2.44, 2)

  // Dragged by a press on its line, off its centre: moved 1 m east, in one undo step.
  const svg = (await page.getByTestId('plan-overlay').boundingBox())!
  const from = { x: svg.x + (x1 * 3 + x2) / 4, y: svg.y + Number(await line.getAttribute('y1')) }
  await dragWithoutHover(page, from, { x: from.x + 1 / zoom, y: from.y })
  await expect.poll(async () => (await sceneNodes(page)).find((n) => n.id === 'b')!.position.x).toBeCloseTo(2.6, 1)
  await activate(page, page.getByRole('button', { name: 'Undo', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).find((n) => n.id === 'b')!.position.x).toBeCloseTo(1.6, 6)
})

test('speed: an orbit frame with 8 bounce sources, against bounce off (measured and reported, on the iPad project)', async ({ page }) => {
  test.skip(test.info().project.name !== 'ipad', 'measured on the iPad project')
  await atQualityTier(page, 'medium')
  // Three Fresnels in a walled corner with boxes: far more than 8 candidate sources, so Medium's budget of 8 is full.
  const nodes = [
    box('b1'),
    { ...box('b2', { x: -1.5, y: 0.5, z: -1 }), name: 'Box 2' },
    { ...box('b3', { x: 1.2, y: 0.5, z: -1.5 }), name: 'Box 3' },
    KEY,
    spot('k2', 'Fresnel spot 2', { x: 2.5, y: 2.5, z: 2 }, { x: 0, y: 0.5, z: -1 }),
    spot('k3', 'Fresnel spot 3', { x: 0, y: 3, z: 3 }, { x: 0, y: 0, z: -1 }),
    wall('w1', { x: -3, z: -3 }, { x: 3, z: -3 }),
    { ...wall('w2', { x: -3, z: -3 }, { x: -3, z: 2 }), name: 'Wall 2' },
  ]
  await openSceneDocument(page, scene('Speed', nodes))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  await settled(page)
  expect((await bounceSources(page)).length).toBe(8)
  type Hook = { timeFrames(n: number, editorOnly?: boolean): number[] }
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!
  const orbitFrames = async () => {
    // As orbit frames (the editor view only); the first few compile and warm up.
    await page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.timeFrames(5, true))
    return median(await page.evaluate(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E.timeFrames(40, true)))
  }
  const withBounce = await orbitFrames()
  await activate(page, page.getByRole('button', { name: 'Environment', exact: true }))
  await activate(page, page.getByRole('checkbox', { name: 'Bounce light', exact: true }))
  await page.keyboard.press('Escape')
  await settled(page)
  expect(await bounceSources(page)).toEqual([])
  const without = await orbitFrames()
  // And with a diffusion frame's shadow-casting spot light (the frame scene below), against the same scene with the frame hidden and bounce off.
  await openSceneDocument(page, scene('Speed frame', [box('box'), SIDE_KEY, frameNode(true)]))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  await settled(page)
  expect((await bounceSources(page)).some((x) => x.kind === 'frame')).toBe(true)
  const withFrame = await orbitFrames()
  await openSceneDocument(page, scene('Speed no frame', [box('box'), SIDE_KEY, frameNode(false)], false))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  await settled(page)
  const plain = await orbitFrames()
  const note = `orbit frame median: ${withBounce.toFixed(2)} ms with 8 bounce sources, ${without.toFixed(2)} ms with bounce off (x${(withBounce / without).toFixed(2)}); with a frame and its shadow light ${withFrame.toFixed(2)} ms, ${plain.toFixed(2)} ms without (x${(withFrame / plain).toFixed(2)})`
  test.info().annotations.push({ type: 'bounce-speed', description: note })
  console.log(note)
  expect(withBounce).toBeGreaterThan(0)
})

// ---- Diffusion frames (M3 Task 5c-2) ----

/** A Fresnel low to the left of the box (its shadow falls to the right, +X), and a full-grid 12x12 frame between them, facing the light. */
const SIDE_KEY = spot('key', 'Fresnel spot 1', { x: -3, y: 3.5, z: 0 }, { x: 0, y: 0.5, z: 0 })
function frameNode(visible: boolean) {
  const at = { x: -1.5, y: 2.2, z: 0 }
  return { id: 'f', kind: 'frame', name: 'Diffusion frame 1', parentId: null, transform: { position: at, rotation: spot('x', 'x', at, SIDE_KEY.transform.position).transform.rotation, scale: ONE }, visible, size: '12x12', material: 'full', target: SIDE_KEY.transform.position }
}
/** The box's top, lit by the Fresnel (the frame is not between it and the editor camera). */
const TOP = { x: 0.1, y: 1.001, z: 0.1 }

/** Luminance along a line across the far edge of the box's shadow on the floor (x from 1.3 to 2.5 m at z = 0; the edge is near 1.9 m), one reading per 3 cm. */
async function acrossShadowEdge(page: Page): Promise<number[]> {
  await settled(page)
  type Hook = { luminanceAtWorld(w: V): number | null }
  return page.evaluate(() => {
    const hook = (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E
    const out: number[] = []
    for (let i = 0; i <= 40; i++) out.push(hook.luminanceAtWorld({ x: 1.3 + i * 0.03, y: 0.001, z: 0 }) ?? NaN)
    return out
  })
}

/** How many readings the edge's transition spans: those between 10% and 90% of the way from the darkest reading to the brightest. */
function transitionWidth(v: number[]): number {
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  return v.filter((x) => x > lo + 0.1 * (hi - lo) && x < lo + 0.9 * (hi - lo)).length
}

test('a full-grid frame between a Fresnel and a box diffuses it: the lit side darker by about what it lets through, the shadow edge softer', async ({ page }) => {
  await openSceneDocument(page, scene('Frame', [box('box'), SIDE_KEY, frameNode(false)]))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  await settled(page)
  const before = await luminanceAtWorld(page, TOP)
  requireFloatTargets(before === null)
  const edgeBefore = await acrossShadowEdge(page)

  // Shown: the frame takes most of the beam.
  await activate(page, page.getByRole('treeitem', { name: 'Diffusion frame 1' }))
  await activate(page, page.getByLabel('Visible', { exact: true }))
  await expect.poll(async () => (await bounceSources(page)).some((s) => s.kind === 'frame' && s.lightId === 'key')).toBe(true)
  const after = (await luminanceAtWorld(page, TOP))!
  const edgeAfter = await acrossShadowEdge(page)
  const ratio = after / before!
  const note = `lit top ${before!.toFixed(1)} -> ${after.toFixed(1)} nits (x${ratio.toFixed(2)}); shadow edge ${transitionWidth(edgeBefore)} -> ${transitionWidth(edgeAfter)} readings`
  test.info().annotations.push({ type: 'frame', description: note })
  console.log(note)
  // Darker, but not by more than full grid's transmission (0.5) predicts, with a margin of 0.15 for the light the frame spreads away.
  expect(ratio).toBeLessThan(1)
  expect(ratio).toBeGreaterThan(0.5 - 0.15)
  expect(transitionWidth(edgeAfter)).toBeGreaterThanOrEqual(2 * Math.max(1, transitionWidth(edgeBefore)))
  // The shadow is still there, softened, not gone (review ruling B): its core (the first readings, behind the box) at least 25% darker than the
  // lit floor past its edge (the last readings).
  const core = Math.min(...edgeAfter.slice(0, 5))
  const lit = Math.max(...edgeAfter.slice(-5))
  expect((lit - core) / lit, `shadow core ${core.toFixed(2)} against lit floor ${lit.toFixed(2)} nits`).toBeGreaterThan(0.25)
  expect(frameShadows(await page.evaluate(() => (window as unknown as { __lightStudioE2E: { shadowMaps(): { type: string }[] } }).__lightStudioE2E.shadowMaps()))).toBe(1)
})

/** How many shadow-casting spot lights there are in all (the key's and the frame's). */
const frameShadows = (maps: { type: string }[]) => maps.filter((m) => m.type === 'SpotLight').length - 1

test('in the plan a frame is drawn with its name, cuts the beam with a fan beyond it, and can be dragged', async ({ page }) => {
  await openSceneDocument(page, scene('Frame plan', [box('box'), SIDE_KEY, frameNode(true)]))
  await page.goto('/?e2e&layout=new')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await activate(page, page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name: 'Plan', exact: true }))
  await settled(page)
  await expect(page.getByTestId('frame-f')).toHaveCount(1)
  await expect(page.getByTestId('plan-overlay').getByText('Diffusion frame 1', { exact: true })).toBeVisible()
  await expect(page.getByTestId('beam-key')).toHaveAttribute('data-cut', 'f')
  await expect(page.getByTestId('fan-key')).toHaveCount(1)

  // Dragged by its line (off its middle): 1 m north (up the screen), one undo step.
  const line = page.getByTestId('frame-f')
  const zoom = await page.evaluate(() => (window as unknown as { __lightStudioE2E: { planZoom(): { metresPerPixel: number } } }).__lightStudioE2E.planZoom().metresPerPixel)
  const svg = (await page.getByTestId('plan-overlay').boundingBox())!
  const [x1, y1, x2, y2] = await Promise.all(['x1', 'y1', 'x2', 'y2'].map(async (k) => Number(await line.getAttribute(k))))
  const from = { x: svg.x + (x1! * 3 + x2!) / 4, y: svg.y + (y1! * 3 + y2!) / 4 }
  await dragWithoutHover(page, from, { x: from.x, y: from.y - 1 / zoom })
  await expect.poll(async () => (await sceneNodes(page)).find((n) => n.id === 'f')!.position.z).toBeCloseTo(-1, 1)
  await activate(page, page.getByRole('button', { name: 'Undo', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).find((n) => n.id === 'f')!.position.z).toBeCloseTo(0, 6)
})

test('a board and a frame are duplicated and deleted from their object ring in the plan, each one undo step', async ({ page }) => {
  const board = { id: 'b', kind: 'board', name: 'Bounce board 1', parentId: null, transform: { position: { x: 2, y: 1.3, z: 2 }, rotation: ID, scale: ONE }, visible: true, size: '4x4', surface: 'white', target: null }
  await openSceneDocument(page, scene('Ring', [box('box'), board, { ...frameNode(true), id: 'f' }]))
  await page.goto('/?e2e&layout=new')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await activate(page, page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name: 'Light', exact: true }))
  await activate(page, page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name: 'Plan', exact: true }))
  for (const [id, name] of [['b', 'Bounce board 1'], ['f', 'Diffusion frame 1']] as const) {
    await settled(page)
    const line = page.getByTestId(`${id === 'b' ? 'board' : 'frame'}-${id}`)
    const svg = (await page.getByTestId('plan-overlay').boundingBox())!
    const [x1, y1, x2, y2] = await Promise.all(['x1', 'y1', 'x2', 'y2'].map(async (k) => Number(await line.getAttribute(k))))
    const on = { x: svg.x + (x1! * 3 + x2!) / 4, y: svg.y + (y1! * 3 + y2!) / 4 }
    const ring = page.getByRole('menu', { name: name, exact: true })
    await holdAt(page, on)
    await expect(ring).toBeVisible()
    await activate(page, ring.getByRole('menuitem', { name: 'Duplicate', exact: true }))
    await expect.poll(async () => (await sceneNodes(page)).filter((n) => n.name === `${name} copy`).length).toBe(1)
    await activate(page, page.getByRole('button', { name: 'Undo', exact: true }))
    await expect.poll(async () => (await sceneNodes(page)).filter((n) => n.name === `${name} copy`).length).toBe(0)
    await settled(page)
    await holdAt(page, on)
    await expect(ring).toBeVisible()
    await activate(page, ring.getByRole('menuitem', { name: 'Delete', exact: true }))
    await expect.poll(async () => (await sceneNodes(page)).some((n) => n.id === id)).toBe(false)
    await activate(page, page.getByRole('button', { name: 'Undo', exact: true }))
    await expect.poll(async () => (await sceneNodes(page)).some((n) => n.id === id)).toBe(true)
  }
})

test('a white 4x4 board 1 m from the shadow side, set at 45 degrees between the key and the subject, fills it 2 to 3.5 stops under the key (measured)', async ({ page }) => {
  // The key a quarter-turn round from the board: from the front (+Z), the box's lit face toward it; the board 1 m to the right of the box's
  // right (+X) face, turned halfway between the key and the box face (as a board is set), in the key's beam.
  const key = spot('key', 'Fresnel spot 1', { x: 0, y: 1, z: 3.5 }, { x: 0, y: 0.5, z: 0 }, 70)
  const at = { x: 1.5, y: 0.61, z: 0.5 }
  const aim = { x: 0.2, y: 0.61, z: 0.95 } // the bisector of the ways to the key and to the box's face, seen from the board
  const board = { id: 'b', kind: 'board', name: 'Bounce board 1', parentId: null, transform: { position: at, rotation: spot('x', 'x', at, aim).transform.rotation, scale: ONE }, visible: true, size: '4x4', surface: 'white', target: aim }
  await openSceneDocument(page, scene('Fill', [box('box'), key, board], false))
  await activate(page, page.getByRole('button', { name: 'Lit', exact: true }))
  await settled(page)
  const keyFace = (await luminanceAtWorld(page, { x: 0.1, y: 0.5, z: 0.501 }))!
  const offFill = (await luminanceAtWorld(page, { x: 0.501, y: 0.5, z: 0.1 }))!
  await activate(page, page.getByRole('button', { name: 'Environment', exact: true }))
  await activate(page, page.getByRole('checkbox', { name: 'Bounce light', exact: true }))
  await page.keyboard.press('Escape')
  await settled(page)
  const onFill = (await luminanceAtWorld(page, { x: 0.501, y: 0.5, z: 0.1 }))!
  const sources = await bounceSources(page)
  const stops = Math.log2(keyFace / onFill)
  const note = `key face ${keyFace.toFixed(1)} nits; shadow side ${offFill.toFixed(2)} without bounce, ${onFill.toFixed(2)} with: ${stops.toFixed(2)} stops under the key; board source ${JSON.stringify(sources.find((s) => s.id.startsWith('b:')))}`
  test.info().annotations.push({ type: 'fill', description: note })
  console.log(note)
  // What the geometry gives: the board takes about half the key's illuminance at 45 degrees, reflects 0.85, and fills the face through a
  // form factor of about 0.3 (1.22 m square at 1 m, turned): 0.85 x 0.55 x 0.3, about 2.8 stops under.
  expect(stops).toBeGreaterThan(2)
  expect(stops).toBeLessThan(3.5)
})
