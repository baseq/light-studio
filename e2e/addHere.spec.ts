import { test, expect, activate, addFromAddButton, holdAt, nodeIdOf, sceneNodes, screenPointOf, settled, tapEmptyScene } from './helpers.js'

// UX review p1: a hold meant for the floor landed on an object and opened its ring, with no way to add there (hit-areas design, rule 2).
test('a hold on a box: "Add here" opens the add ring there, and a box is added at the floor point held, not at the default place', async ({ page }) => {
  await page.goto('/?e2e')
  await addFromAddButton(page, 'Box')
  const box = await nodeIdOf(page, 'Box 1')
  await tapEmptyScene(page)
  await settled(page)
  await holdAt(page, await screenPointOf(page, box))
  const ring = page.getByRole('menu', { name: 'Box 1', exact: true })
  await expect(ring).toBeVisible()
  await activate(page, ring.getByRole('menuitem', { name: 'Add here', exact: true }))
  const add = page.getByRole('menu', { name: 'Add', exact: true })
  await expect(add).toBeVisible()
  await activate(page, add.getByRole('menuitem', { name: 'Box', exact: true }))
  await expect.poll(async () => (await sceneNodes(page)).filter((n) => n.kind === 'prop').length).toBe(2)
  const second = (await sceneNodes(page)).find((n) => n.name === 'Box 2')!
  const first = (await sceneNodes(page)).find((n) => n.name === 'Box 1')!
  // The ray through the box's middle meets the floor beyond it: not where Box 1 stands (the default place), within 2 m of the box (deferred-minors A1).
  const apart = Math.hypot(second.position.x - first.position.x, second.position.z - first.position.z)
  expect(apart).toBeGreaterThan(0.05)
  expect(apart).toBeLessThan(2.01)
})
