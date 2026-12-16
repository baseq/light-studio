import { type Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, dragEmptyArea, editorState, fill, freshNewLayout, nodeIdNamed, sceneNodes, settled, tapAt, tapEmptyScene } from './helpers.js'

// The plan keeps the selection clear of the side view (docs/superpowers/specs/2026-12-07-side-view-clear-design.md, UX review m3).

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
type Rect = { x: number; y: number; width: number; height: number }
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
const planPoint = (page: Page, w: World) => call<Point>(page, 'planPointAtWorld', w)
const planView = (page: Page) => call<{ centre: { x: number; z: number }; metresPerPixel: number }>(page, 'planZoom')
const radio = (page: Page, group: 'View' | 'Stage', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const sideView = (page: Page) => page.getByRole('group', { name: 'Side view', exact: true })
const positionOf = async (page: Page, name: string) => (await sceneNodes(page)).find((n) => n.name === name)!.position

test('a light under the side view in both corners: selecting it pans the plan up until the light shows above it', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await activate(page, radio(page, 'View', 'Plan'))
  await activate(page, radio(page, 'Stage', 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  const id = await nodeIdNamed(page, 'Fresnel spot 1')
  await settled(page)
  await expect(sideView(page)).toBeVisible()
  // Where the side view stands with the light selected (bottom right), and the plan's scale.
  const box = (await sideView(page).boundingBox())!
  const editor = (await call<{ editor: Rect | null }>(page, 'viewRects')).editor!
  const o = await planPoint(page, { x: 0, y: 0, z: 0 })
  const mpp = (await planView(page)).metresPerPixel
  const world = (s: Point) => ({ x: Math.round((s.x - o.x) * mpp * 100) / 100, z: Math.round((s.y - o.y) * mpp * 100) / 100 })
  // The target under where the left corner would be, the light under the right one, both halfway down the side view.
  const y = box.y + box.height / 2
  const t = world({ x: editor.x + 16 + box.width / 2, y })
  const l = world({ x: box.x + box.width / 2, y })
  await fill(page, 'Target X', String(t.x))
  await fill(page, 'Target Z', String(t.z))
  await fill(page, 'Position X', String(l.x))
  await fill(page, 'Position Z', String(l.z))
  await expect.poll(async () => (await positionOf(page, 'Fresnel spot 1')).z).toBeCloseTo(l.z, 6)
  // Deselect, then select it again with a tap on its symbol.
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  const before = (await planView(page)).centre.z
  const p = await positionOf(page, 'Fresnel spot 1')
  await tapAt(page, await planPoint(page, p))
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(id)
  await expect(sideView(page)).toBeVisible()
  // The plan panned up (the zoom kept), and the light's symbol is now above the side view.
  await expect.poll(async () => (await planView(page)).centre.z).toBeGreaterThan(before)
  expect((await planView(page)).metresPerPixel).toBe(mpp)
  await settled(page)
  const after = (await sideView(page).boundingBox())!
  const symbol = await planPoint(page, p)
  expect(symbol.y).toBeLessThanOrEqual(after.y - 20)

  // Once per selection: panned back under the side view by the user, then in 3D and back with it still selected, the plan is where the
  // user left it (owner decision 2026-12-16).
  const panned = (await planView(page)).centre.z
  await dragEmptyArea(page, { dx: 0, dy: 60 }, 'middle')
  await expect.poll(async () => (await planView(page)).centre.z).toBeLessThan(panned)
  await settled(page)
  const left = await planView(page)
  expect((await editorState(page)).selectedId).toBe(id)
  await activate(page, radio(page, 'View', '3D'))
  await expect(sideView(page)).toHaveCount(0)
  await activate(page, radio(page, 'View', 'Plan'))
  await expect(sideView(page)).toBeVisible()
  await settled(page)
  expect(await planView(page)).toEqual(left)
})
