import { expect, test, type Page } from '@playwright/test'
import { dragGizmoHandle, nodeIdOf, press, screenAxisOf } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const num = async (page: Page, label: string) => Number(await field(page, label).inputValue())
const isMultiple = (v: number, step: number) => Math.abs(v / step - Math.round(v / step)) < 1e-3

async function addBox(page: Page): Promise<string> {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  return nodeIdOf(page, 'Box 1')
}

/** One Undo restores the pre-drag value; the next undoes the add, so the drag was exactly one history entry. */
async function expectOneUndoStep(page: Page, label: string, before: string) {
  await press(page, 'Undo')
  await expect(field(page, label)).toHaveValue(before)
  await press(page, 'Undo')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveCount(0)
}

test('a rotate gizmo drag snaps to 15 degree steps and is one undo step', async ({ page }) => {
  const id = await addBox(page)
  await press(page, 'Rotate')
  // The Y ring turns the box about the vertical axis; a sideways drag turns it.
  await dragGizmoHandle(page, id, 'Y', { dx: 140, dy: 0 })
  await expect.poll(async () => Math.abs(await num(page, 'Rotation Y'))).toBeGreaterThan(0)
  for (const axis of ['X', 'Y', 'Z']) expect(isMultiple(await num(page, `Rotation ${axis}`), 15)).toBe(true)
  await expectOneUndoStep(page, 'Rotation Y', '0')
})

test('a scale gizmo drag snaps to 0.1 steps and is one undo step', async ({ page }) => {
  const id = await addBox(page)
  await press(page, 'Scale')
  const dir = await screenAxisOf(page, id, 'x')
  await dragGizmoHandle(page, id, 'X', { dx: dir.x * 120, dy: dir.y * 120 })
  await expect.poll(() => num(page, 'Scale X')).not.toBe(1)
  expect(isMultiple(await num(page, 'Scale X'), 0.1)).toBe(true)
  await expect(field(page, 'Scale Y')).toHaveValue('1')
  await expect(field(page, 'Scale Z')).toHaveValue('1')
  await expectOneUndoStep(page, 'Scale X', '1')
})
