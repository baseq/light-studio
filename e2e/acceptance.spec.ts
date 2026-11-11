import { expect, test, type Page } from '@playwright/test'
import { activate, dragFromNode, fill, nodeIdOf, press, storedNodes } from './helpers.js'

const item = (page: Page, name: string) => page.getByRole('treeitem', { name, exact: true })
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const status = (page: Page, text: string) => page.getByText(text, { exact: true })

async function add(page: Page, shape: string, name: string) {
  await press(page, 'Add')
  await press(page, shape)
  await expect(item(page, name)).toBeVisible()
  await expect(field(page, 'Name')).toHaveValue(name) // the new object is selected
}

async function select(page: Page, name: string) {
  await activate(page, item(page, name))
  await expect(field(page, 'Name')).toHaveValue(name)
}

test('M0 journey', async ({ page }) => {
  test.setTimeout(90_000) // a long journey on software-rendered WebGL
  await page.goto('/?e2e')
  await expect(status(page, 'Saved')).toBeVisible()

  await add(page, 'Box', 'Box 1')
  await add(page, 'Sphere', 'Sphere 1')
  await add(page, 'Plane', 'Plane 1')

  // Move the sphere with a real gizmo drag: select it through its hierarchy row, so its gizmo sits on its origin.
  await select(page, 'Sphere 1')
  const sphereId = await nodeIdOf(page, 'Sphere 1')
  await dragFromNode(page, sphereId, { dx: 120, dy: 0 })
  await expect
    .poll(async () => Math.abs(Number(await field(page, 'Position X').inputValue())) + Math.abs(Number(await field(page, 'Position Z').inputValue())))
    .toBeGreaterThan(0)
  const sphereX = Number(await field(page, 'Position X').inputValue())
  const sphereZ = Number(await field(page, 'Position Z').inputValue())
  expect(Math.abs(sphereX * 10 - Math.round(sphereX * 10))).toBeLessThan(1e-6) // snapped to the 0.1 m step
  expect(Math.abs(sphereZ * 10 - Math.round(sphereZ * 10))).toBeLessThan(1e-6)
  // After pointer-ups with an object selected the viewport must still refuse browser pans and zooms. The browser
  // intersects touch-action over a touch target's ancestors, so some element from the canvas up must compute to none.
  expect(
    await page.locator('canvas').evaluate((c) => {
      for (let el: Element | null = c; el; el = el.parentElement) if (getComputedStyle(el).touchAction === 'none') return true
      return false
    }),
  ).toBe(true)

  // Rotate the plane 90 degrees in the inspector.
  await select(page, 'Plane 1')
  await fill(page, 'Rotation X', '90')
  await expect(field(page, 'Rotation X')).toHaveValue('90')

  // Scale the box to 2 in X.
  await select(page, 'Box 1')
  await fill(page, 'Scale X', '2')
  await expect(field(page, 'Scale X')).toHaveValue('2')

  // Duplicate the box.
  await press(page, 'Duplicate')
  await expect(item(page, 'Box 1 copy')).toBeVisible()
  await expect(page.getByRole('treeitem')).toHaveCount(4)

  // Hide the plane.
  await select(page, 'Plane 1')
  await activate(page, field(page, 'Visible'))
  await expect(field(page, 'Visible')).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Show Plane 1', exact: true })).toBeVisible()

  // Delete the duplicate, then undo the delete.
  await select(page, 'Box 1 copy')
  await press(page, 'Delete')
  await expect(item(page, 'Box 1 copy')).toHaveCount(0)
  await expect(page.getByRole('treeitem')).toHaveCount(3)
  await press(page, 'Undo')
  await expect(item(page, 'Box 1 copy')).toBeVisible()
  await expect(page.getByRole('treeitem')).toHaveCount(4)

  // Wait for the autosave to catch up with the last edit (the restored copy is stored), then reload.
  await expect
    .poll(async () => (await storedNodes(page)).map((n) => n.name).sort(), { timeout: 15_000 })
    .toEqual(['Box 1', 'Box 1 copy', 'Plane 1', 'Sphere 1'])
  await expect(status(page, 'Saved')).toBeVisible()
  await page.reload()

  await expect(page.getByRole('treeitem')).toHaveCount(4)
  await select(page, 'Sphere 1')
  await expect(field(page, 'Position X')).toHaveValue(String(sphereX))
  await expect(field(page, 'Position Z')).toHaveValue(String(sphereZ))
  await select(page, 'Plane 1')
  await expect(field(page, 'Visible')).not.toBeChecked()
  await expect(field(page, 'Rotation X')).toHaveValue('90')
  await select(page, 'Box 1')
  await expect(field(page, 'Scale X')).toHaveValue('2')
})
