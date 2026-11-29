import { type Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, dragWithoutHover, fill, freshNewLayout, press, readStoredScene, savedToStorage, sceneNodes, settled, tapAt, tapEmptyScene } from './helpers.js'

// M3 Task 5b: scene boundaries, chosen in the New scene dialog, drawn in the plan and kept on every move; position as slider and number;
// scene version 8.

type Point = { x: number; y: number }
type World = { x: number; y: number; z: number }
/** Calls a method of the browser hook (`/?e2e`) with arguments. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>

const planPoint = (page: Page, w: World) => call<Point>(page, 'planPointAtWorld', w)
const editorRect = async (page: Page) => (await call<{ editor: { x: number; y: number; width: number; height: number } }>(page, 'viewRects')).editor
const viewRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name, exact: true })
const positionOf = async (page: Page, name: string) => (await sceneNodes(page)).find((n) => n.name === name)!.position
const storedBounds = async (page: Page) => (JSON.parse(await readStoredScene(page)) as { bounds: unknown }).bounds

/** Where the overlay draws the bounds rectangle on the page (CSS px). */
async function boundsRectOnPage(page: Page): Promise<{ left: number; top: number; right: number; bottom: number }> {
  const g = page.getByTestId('plan-bounds')
  const n = async (a: string) => Number(await g.getAttribute(`data-${a}`))
  return { left: await n('left'), top: await n('top'), right: await n('right'), bottom: await n('bottom') }
}

test('a Small room is 6 x 6 x 3 m: drawn in the plan, a box dragged past its edge stops there, a typed height is held, kept on reload', async ({ page }) => {
  await freshNewLayout(page)

  // New scene: the dialog, "Small room", Create.
  await press(page, 'Scene menu')
  await press(page, 'New scene')
  const dialog = page.getByRole('dialog', { name: 'New scene', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('radio', { name: /^Sound stage/ })).toHaveAttribute('aria-checked', 'true')
  await activate(page, dialog.getByRole('radio', { name: /^Small room/ }))
  await expect(dialog.getByLabel('Width value', { exact: true })).toHaveValue('6')
  await expect(dialog.getByLabel('Height value', { exact: true })).toHaveValue('3')
  await activate(page, dialog.getByRole('button', { name: 'Create', exact: true }))
  await expect(dialog).toHaveCount(0)
  await savedToStorage(page)
  await expect.poll(() => storedBounds(page)).toEqual({ width: 6, depth: 6, height: 3 })

  // The plan of the empty scene fits the bounds; their rectangle is drawn at their floor corners.
  await activate(page, viewRadio(page, 'Plan'))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  await settled(page)
  const r = await boundsRectOnPage(page)
  const nw = await planPoint(page, { x: -3, y: 0, z: -3 })
  const se = await planPoint(page, { x: 3, y: 0, z: 3 })
  const ne = await planPoint(page, { x: 3, y: 0, z: -3 })
  const sw = await planPoint(page, { x: -3, y: 0, z: 3 })
  for (const [got, want] of [[r.left, nw.x], [r.top, nw.y], [r.right, se.x], [r.bottom, se.y], [r.right, ne.x], [r.top, ne.y], [r.left, sw.x], [r.bottom, sw.y]] as const) {
    expect(Math.abs(got - want)).toBeLessThanOrEqual(1)
  }
  const editor = await editorRect(page)
  expect(r.left).toBeGreaterThan(editor.x)
  expect(r.right).toBeLessThan(editor.x + editor.width)

  // A box at the centre, dragged far past the right edge: its position stops at x = 3. The position is held, not the box's extent, so half
  // of the 1 m box sticks out past the edge.
  await addFromAddButton(page, 'Box')
  await expect.poll(async () => (await sceneNodes(page)).length).toBe(1)
  await tapEmptyScene(page)
  await expect(page.getByRole('complementary', { name: 'Settings', exact: true })).toHaveCount(0)
  await settled(page)
  const from = await planPoint(page, { x: 0, y: 0, z: 0 })
  const to = { x: editor.x + editor.width - 10, y: from.y }
  // Well past the edge of the room (the fit leaves a margin outside it).
  expect(to.x).toBeGreaterThan(r.right + 20)
  await dragWithoutHover(page, from, to)
  await expect.poll(async () => (await positionOf(page, 'Box 1')).x).toBe(3)
  expect((await positionOf(page, 'Box 1')).z).toBe(0)

  // Its Position X slider reads 3, at the right end of its track.
  await tapAt(page, await planPoint(page, { x: 3, y: 0, z: 0 }))
  const slider = page.getByLabel('X position slider', { exact: true })
  await expect(slider).toBeVisible()
  await expect(slider).toHaveAttribute('max', '3')
  await expect(slider).toHaveValue('3')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('3')

  // 50 typed into Position Y becomes 3, the room's height.
  await fill(page, 'Position Y', '50')
  await expect(page.getByLabel('Position Y', { exact: true })).toHaveValue('3')
  await expect.poll(async () => (await positionOf(page, 'Box 1')).y).toBe(3)

  // Saved and reloaded: the bounds are kept, and so is the box at the edge.
  await savedToStorage(page)
  await page.reload()
  await settled(page)
  await expect.poll(() => storedBounds(page)).toEqual({ width: 6, depth: 6, height: 3 })
  await expect.poll(async () => (await sceneNodes(page)).length).toBe(1)
  expect(await positionOf(page, 'Box 1')).toEqual({ x: 3, y: 3, z: 0 })
})
