import { type Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, fill, freshNewLayout, nodeIdNamed, sceneNodes, settled, tapEmptyScene } from './helpers.js'

// Camera placement (docs/superpowers/specs/2026-12-01-camera-placement-design.md): a new camera stands round its subject, 2.5-6 m away at
// eye height, each further one 30 degrees round; the camera stage's small plan frames the objects.

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
type Rect = { x: number; y: number; width: number; height: number }
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
const radio = (page: Page, group: 'Stage' | 'View', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const positionOf = async (page: Page, name: string): Promise<World> => (await sceneNodes(page)).find((n) => n.name === name)!.position

/** A 0.75 m table at the origin, then the Camera stage. */
async function tableThenCameraStage(page: Page) {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await fill(page, 'Height', '0.75')
  await expect.poll(async () => (await positionOf(page, 'Box 1')).y).toBeCloseTo(0.375, 6)
  await activate(page, radio(page, 'Stage', 'Camera'))
  await settled(page)
}

test('two cameras added in a row stand 2.5-6 m from the table at 1.6 m, 30° apart round it, both aimed at its top', async ({ page }) => {
  await tableThenCameraStage(page)
  await addFromAddButton(page, 'Camera')
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === 'Camera 1')).toBe(true)
  await addFromAddButton(page, 'Camera')
  await expect.poll(async () => (await sceneNodes(page)).some((n) => n.name === 'Camera 2')).toBe(true)
  const angles: number[] = []
  for (const name of ['Camera 1', 'Camera 2']) {
    const p = await positionOf(page, name)
    expect(p.y).toBeCloseTo(1.6, 6)
    const d = Math.hypot(p.x, p.z)
    expect(d).toBeGreaterThanOrEqual(2.5 - 1e-6)
    expect(d).toBeLessThanOrEqual(6 + 1e-6)
    angles.push(Math.atan2(p.x, p.z))
    const t = (await call<World | null>(page, 'nodeTarget', await nodeIdNamed(page, name)))!
    expect(t.x).toBeCloseTo(0, 6)
    expect(t.y).toBeCloseTo(0.75, 2)
    expect(t.z).toBeCloseTo(0, 6)
  }
  let apart = Math.abs(angles[0]! - angles[1]!)
  if (apart > Math.PI) apart = 2 * Math.PI - apart
  expect(apart).toBeCloseTo(Math.PI / 6, 6)
})

test('the camera stage’s small plan frames the objects, and the full-size plan the whole set again (rules 7 and 8)', async ({ page }) => {
  await tableThenCameraStage(page)
  await activate(page, radio(page, 'View', 'Plan'))
  await tapEmptyScene(page)
  await settled(page)
  const views = await call<{ editor: Rect | null; inset: string | null }>(page, 'viewRects')
  expect(views.inset).toBe('editor')
  const small = views.editor!
  const at = await call<Point>(page, 'planPointAtWorld', { x: 0, y: 0, z: 0 })
  // The table is framed in the small plan: in it, and much larger than the whole 20 m set would allow (20 m in ~250 px: 0.1 m per px).
  expect(at.x).toBeGreaterThan(small.x)
  expect(at.x).toBeLessThan(small.x + small.width)
  const zoomed = (await call<{ metresPerPixel: number }>(page, 'planZoom')).metresPerPixel
  expect(zoomed).toBeLessThan(20 / small.width)
  // Back in the Set stage, the full-size plan frames the whole set again.
  await activate(page, radio(page, 'Stage', 'Set'))
  await activate(page, radio(page, 'View', 'Plan'))
  await settled(page)
  const full = (await call<{ editor: Rect | null }>(page, 'viewRects')).editor!
  const corner = await call<Point>(page, 'planPointAtWorld', { x: -10, y: 0, z: -10 })
  expect(corner.x).toBeGreaterThanOrEqual(full.x)
  const far = await call<Point>(page, 'planPointAtWorld', { x: 10, y: 0, z: 10 })
  expect(far.x).toBeLessThanOrEqual(full.x + full.width)
  expect(far.y).toBeLessThanOrEqual(full.y + full.height)
})
