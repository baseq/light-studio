import { expect, test } from '@playwright/test'
import { deselect, tapAt, dragEmptyArea, dragFromNode, fill, nodeIdOf, press, screenPointOf, tapNode } from './helpers.js'

async function addBox(page: import('@playwright/test').Page) {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
  return nodeIdOf(page, 'Box 1')
}

test('add, select in the viewport, edit, undo, redo', async ({ page }) => {
  const id = await addBox(page)
  await deselect(page)
  await expect(page.getByText('Nothing selected', { exact: true })).toBeVisible()
  await tapNode(page, id)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await fill(page, 'Position X', '1.5')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1.5')
  await press(page, 'Undo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0')
  await press(page, 'Redo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1.5')
})

test('a gizmo drag is one snapped, undoable edit', async ({ page }) => {
  const id = await addBox(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await dragFromNode(page, id, { dx: 120, dy: 0 })
  await expect
    .poll(async () => {
      const x = Number(await page.getByLabel('Position X', { exact: true }).inputValue())
      const z = Number(await page.getByLabel('Position Z', { exact: true }).inputValue())
      return Math.abs(x) + Math.abs(z)
    })
    .toBeGreaterThan(0)
  const x = Number(await page.getByLabel('Position X', { exact: true }).inputValue())
  const z = Number(await page.getByLabel('Position Z', { exact: true }).inputValue())
  expect(Math.abs(x * 10 - Math.round(x * 10))).toBeLessThan(1e-6)
  expect(Math.abs(z * 10 - Math.round(z * 10))).toBeLessThan(1e-6)
  await press(page, 'Undo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0')
  await expect(page.getByLabel('Position Z', { exact: true })).toHaveValue('0')
})

test('tapping a gizmo handle neither deselects nor adds an undo step', async ({ page }) => {
  const id = await addBox(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  // The Y arrow rises straight up from the origin, above the box's top face.
  const o = await screenPointOf(page, id)
  await tapAt(page, { x: o.x, y: o.y - 100 })
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await press(page, 'Undo') // undoes the add, not a phantom move
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveCount(0)
})

test('orbiting does not select or move anything', async ({ page }) => {
  await addBox(page)
  await deselect(page)
  await dragEmptyArea(page, { dx: 150, dy: 40 })
  await expect(page.getByText('Nothing selected', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled() // only the add
  await press(page, 'Undo')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled() // no move was recorded
})

test('every control is at least 44 px', async ({ page }) => {
  await addBox(page)
  for (const el of await page.getByRole('button').all()) {
    const b = await el.boundingBox()
    if (!b) continue
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44)
  }
})
