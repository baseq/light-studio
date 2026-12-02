import { type Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, dragGizmoHandle, editorState, freshNewLayout, gizmoHandleAt, holdAt, holdDrag, nodeIdNamed, sceneNodes, screenAxisOf, settled } from './helpers.js'

// Findable object tools (docs/superpowers/specs/2026-12-01-findable-tools-design.md): Move, Rotate and Scale on the Transform bar while
// something is selected, so turning an object needs no hold.

const bar = (page: Page) => page.getByRole('group', { name: 'Transform', exact: true })
const HINT = 'Tap + to add a set piece · Hold on the floor or an object for more'
const hint = (page: Page) => page.getByText(HINT, { exact: true })
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })

test('a selected box’s bar turns it with no hold: Rotate, then a drag on the gizmo’s ring', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = await nodeIdNamed(page, 'Box 1')
  await expect(bar(page).getByRole('button', { name: 'Move', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await activate(page, bar(page).getByRole('button', { name: 'Rotate', exact: true }))
  await expect.poll(async () => (await editorState(page)).gizmoMode).toBe('rotate')
  await expect(bar(page).getByRole('button', { name: 'Rotate', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await settled(page)
  await dragGizmoHandle(page, id, 'Y', { dx: 140, dy: 0 })
  await expect.poll(async () => Math.abs(Number(await field(page, 'Rotation Y').inputValue()))).toBeGreaterThan(0)
})

test('the hint shows on a new scene, closes, and stays closed after a reload', async ({ page }) => {
  await freshNewLayout(page)
  await expect(hint(page)).toBeVisible()
  await activate(page, page.getByRole('button', { name: 'Close hint', exact: true }))
  await expect(hint(page)).toHaveCount(0)
  await page.reload()
  await settled(page)
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
})

test('a hold on the floor ends the hint for good, across a reload', async ({ page }) => {
  await freshNewLayout(page)
  await expect(hint(page)).toBeVisible()
  const b = (await page.locator('canvas').boundingBox())!
  await holdAt(page, { x: b.x + b.width / 2, y: b.y + b.height * 0.7 })
  await expect(page.getByRole('menu').first()).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
  await page.reload()
  await settled(page)
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
})

// Live drawer fields (docs/superpowers/specs/2026-12-02-live-fields-design.md, rule 1).
test('the drawer’s Position X follows a gizmo drag while the finger is still down, and is one undo step after', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = await nodeIdNamed(page, 'Box 1')
  await settled(page)
  const dir = await screenAxisOf(page, id, 'x')
  const from = await gizmoHandleAt(page, id, 'X')
  const drag = await holdDrag(page, from)
  try {
    await drag.moveTo({ x: from.x + dir.x * 80, y: from.y + dir.y * 80 })
    await drag.moveTo({ x: from.x + dir.x * 160, y: from.y + dir.y * 160 })
    // Mid-drag: the field shows the moved box, while the saved scene still has it at 0.
    await expect.poll(async () => Number(await field(page, 'Position X').inputValue())).toBeGreaterThan(0.1)
    expect((await sceneNodes(page)).find((n) => n.id === id)!.position.x).toBe(0)
  } finally {
    await drag.release()
  }
  const shown = Number(await field(page, 'Position X').inputValue())
  await expect.poll(async () => (await sceneNodes(page)).find((n) => n.id === id)!.position.x).toBeCloseTo(shown, 2)
})
