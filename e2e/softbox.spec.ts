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
