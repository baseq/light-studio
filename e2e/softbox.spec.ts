import { expect, luminanceAtWorld, openSceneDocument, requireFloatTargets, settled, test } from './helpers.js'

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

/** The lamp alone over the grey floor: no environment light and no bounce, so the floor shows the box's direct light only. */
function scene(title: string, box: Record<string, unknown>) {
  const lamp = boxedLamp(box)
  return {
    version: 10,
    metadata: { title, author: '', created: 1, modified: 1 },
    nodes: { [lamp.id]: lamp },
    nodeOrder: [lamp.id],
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
