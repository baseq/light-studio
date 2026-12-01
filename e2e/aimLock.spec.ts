import { type Page } from '@playwright/test'
import {
  test,
  expect,
  activate,
  addFromAddButton,
  dragGizmoHandle,
  dragWithoutHover,
  editorState,
  fill,
  freshNewLayout,
  holdAt,
  nodeIdNamed,
  objectRing,
  press,
  releaseSelectedAim,
  sceneNodes,
  selectNode,
  setSnap,
  settled,
  tapEmptyScene,
} from './helpers.js'

// The aim lock (docs/superpowers/specs/2026-12-01-aim-lock-design.md): an aimed light or camera stays aimed until Release aim; turning it
// directly is not offered; new lights aim at the subject's top; the aimed state shows in the ring, the drawer, the plan and 3D.

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
const targetOf = (page: Page, id: string) => call<World | null>(page, 'nodeTarget', id)
const planPoint = (page: Page, w: World) => call<Point>(page, 'planPointAtWorld', w)
const radio = (page: Page, group: 'View' | 'Stage', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const REASON = 'Aimed at its target: drag its target dot in the Plan, or Release aim'

/** A 0.75 m table (a box 0.75 m high, resting on the floor at the origin), still selected, then a Fresnel added in the Light stage. */
async function tableAndLight(page: Page): Promise<{ light: string; table: string }> {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  // Sized in metres, it stays on the floor (size-in-metres design).
  await fill(page, 'Height', '0.75')
  const table = await nodeIdNamed(page, 'Box 1')
  await expect.poll(async () => (await editorState(page)).selectedId).toBe(table)
  await activate(page, radio(page, 'Stage', 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  const light = await nodeIdNamed(page, 'Fresnel spot 1')
  await settled(page)
  return { light, table }
}

test('with a table selected, a new light aims at the table’s top', async ({ page }) => {
  const { light } = await tableAndLight(page)
  const t = (await targetOf(page, light))!
  expect(t.x).toBeCloseTo(0, 6)
  expect(t.y).toBeCloseTo(0.75, 2)
  expect(t.z).toBeCloseTo(0, 6)
  // The drawer names it.
  await expect(page.getByText('Aimed at Box 1', { exact: true })).toBeVisible()
})

test('an aimed light’s ring disables Rotate with its reason and offers Release aim', async ({ page }) => {
  const { light } = await tableAndLight(page)
  const items = await objectRing(page, light)
  expect(items.find((i) => i.name === 'Rotate')).toEqual({ name: 'Rotate', disabled: true })
  expect(items.find((i) => i.name === 'Release aim')).toEqual({ name: 'Release aim', disabled: false })
  expect(items.find((i) => i.name === 'Aim')).toBeUndefined()
  // The drawer: the rotation fields are read-only and say why.
  await selectNode(page, 'Fresnel spot 1')
  await expect(page.getByLabel('Rotation Y', { exact: true })).toBeDisabled()
  await expect(page.getByText(REASON, { exact: true })).toBeVisible()
})

test('in Rotate mode an aimed light shows move handles and "Aimed: move only"; a move keeps it aimed; r does not turn it', async ({ page }) => {
  const { light } = await tableAndLight(page)
  await selectNode(page, 'Box 1')
  await press(page, 'Rotate')
  await selectNode(page, 'Fresnel spot 1')
  await expect(page.getByText('Aimed: move only', { exact: true })).toBeVisible()
  const target = (await targetOf(page, light))!
  const rotation = await call<{ x: number; y: number; z: number; w: number }>(page, 'nodeRotation', light)
  // The X arrow is there (a move handle) and moves it; it stays aimed at the same target.
  const before = (await sceneNodes(page)).find((n) => n.id === light)!.position
  await dragGizmoHandle(page, light, 'X', { dx: 60, dy: 0 })
  await expect.poll(async () => (await sceneNodes(page)).find((n) => n.id === light)!.position.x).not.toBe(before.x)
  expect(await targetOf(page, light)).toEqual(target)
  // The rotate shortcut does not turn it either.
  await page.keyboard.press('r')
  expect(await targetOf(page, light)).toEqual(target)
  expect(await call(page, 'nodeRotation', light)).not.toEqual(rotation) // re-aimed from where it moved, not turned by hand
})

test('the plan shows no rotate handle for an aimed light, and does after Release aim', async ({ page }) => {
  await tableAndLight(page)
  await activate(page, radio(page, 'View', 'Plan'))
  await selectNode(page, 'Fresnel spot 1')
  await settled(page)
  await expect(page.getByTestId(`aimed-mark-${await nodeIdNamed(page, 'Fresnel spot 1')}`)).toBeAttached()
  await expect(page.getByRole('slider', { name: 'Turn Fresnel spot 1', exact: true })).toHaveCount(0)
  await releaseSelectedAim(page)
  await expect(page.getByRole('slider', { name: 'Turn Fresnel spot 1', exact: true })).toHaveCount(1)
})

test('Release aim from the ring shows its notice; its Undo brings the aim back; after a release Rotate is offered', async ({ page }) => {
  const { light } = await tableAndLight(page)
  const target = (await targetOf(page, light))!
  await tapEmptyScene(page)
  await expect.poll(async () => (await editorState(page)).selectedId).toBeNull()
  await settled(page)
  await holdAt(page, await call<Point>(page, 'screenPointOf', light))
  await activate(page, page.getByRole('menu', { name: 'Fresnel spot 1', exact: true }).getByRole('menuitem', { name: 'Release aim', exact: true }))
  await expect.poll(() => targetOf(page, light)).toBeNull()
  const notice = page.getByRole('status', { name: 'Notice', exact: true })
  await expect(notice).toHaveText(/Fresnel spot 1 is no longer aimed/)
  await activate(page, page.getByRole('button', { name: 'Undo: Fresnel spot 1 is no longer aimed', exact: true }))
  await expect.poll(() => targetOf(page, light)).toEqual(target)
  await expect(notice).toHaveCount(0)
  // Released again: Rotate is offered.
  await selectNode(page, 'Fresnel spot 1')
  await releaseSelectedAim(page)
  expect((await objectRing(page, light)).find((i) => i.name === 'Rotate')).toEqual({ name: 'Rotate', disabled: false })
})

test('a target dot dropped on a box in the plan takes the box’s top as its height', async ({ page }) => {
  const { light } = await tableAndLight(page)
  await selectNode(page, 'Fresnel spot 1')
  // Off the table (it spans -0.5 to 0.5 m), on empty floor in view, higher up.
  await fill(page, 'Target X', '1.2')
  await fill(page, 'Target Y', '1.2')
  await expect.poll(async () => (await targetOf(page, light))?.y).toBe(1.2)
  await activate(page, radio(page, 'View', 'Plan'))
  await setSnap(page, false)
  await settled(page)
  const handle = page.getByRole('button', { name: 'Target of Fresnel spot 1', exact: true })
  const from = { x: Number(await handle.getAttribute('data-x')), y: Number(await handle.getAttribute('data-y')) }
  const onTable = await planPoint(page, { x: 0, y: 0, z: 0 })
  await dragWithoutHover(page, from, onTable)
  await expect.poll(async () => (await targetOf(page, light))?.y).toBeCloseTo(0.75, 2)
})

test('the selected aimed light shows its target marker in 3D, editor-only; a free one or another selection shows none', async ({ page }) => {
  const { light } = await tableAndLight(page)
  await selectNode(page, 'Fresnel spot 1')
  await expect.poll(() => call(page, 'targetMarker')).not.toBeNull()
  const m = (await call<{ at: World; editorOnly: boolean }>(page, 'targetMarker'))!
  const t = (await targetOf(page, light))!
  expect(m.editorOnly).toBe(true)
  expect(m.at.x).toBeCloseTo(t.x, 6)
  expect(m.at.y).toBeCloseTo(t.y, 6)
  expect(m.at.z).toBeCloseTo(t.z, 6)
  await selectNode(page, 'Box 1')
  await expect.poll(() => call(page, 'targetMarker')).toBeNull()
})
