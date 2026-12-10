import { type Page } from '@playwright/test'
import { test, expect, activate, fill, nodeIdOf, openDrawer, press, screenPointOf, settled, tuckDrawer } from './helpers.js'

// A portrait tablet: the settings drawer opens as a bottom sheet over the lower half on a selection (UX review m8), and the object list is a sheet opened from the top bar.
test.use({ viewport: { width: 834, height: 1194 }, hasTouch: true })

const objects = (page: Page) => page.getByRole('region', { name: 'Objects', exact: true })
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Settings', exact: true })

/** Every visible control on the page is at least 44 by 44 CSS pixels. Measured in one pass in the page. */
async function expectTouchTargets(page: Page) {
  const sizes = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, input, select, textarea, [role="treeitem"]')]
      .filter((el) => el.checkVisibility())
      .map((el) => {
        const r = el.getBoundingClientRect()
        return { name: el.getAttribute('aria-label') ?? el.textContent ?? el.tagName, width: r.width, height: r.height }
      }),
  )
  expect(sizes.length).toBeGreaterThan(0)
  expect(sizes.filter((s) => s.width < 44 || s.height < 44)).toEqual([])
}

test('portrait: the drawer and the object list closed by default, the list opened from the top bar, select and edit, 44 px targets', async ({ page }) => {
  // Set here too: the WebKit iPad project's device keeps its landscape viewport over test.use's.
  await page.setViewportSize({ width: 834, height: 1194 })
  await page.goto('/')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(objects(page)).toHaveCount(0)
  await expect(drawer(page)).toHaveCount(0)
  await expectTouchTargets(page)

  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sphere')
  await tuckDrawer(page)

  await press(page, 'Objects')
  await expect(objects(page)).toBeVisible()
  await expect(drawer(page)).toHaveCount(0)
  await expectTouchTargets(page)
  // Choosing a row selects it and closes the list; the drawer opens on it.
  await activate(page, objects(page).getByRole('treeitem', { name: 'Box 1', exact: true }))
  await expect(objects(page)).toHaveCount(0)

  await expect(drawer(page)).toBeVisible()
  await expect(drawer(page).getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  // A full-width sheet from half height to the bottom, not a side column.
  await expect(drawer(page)).toHaveAttribute('data-mode', 'sheet')
  await expect.poll(async () => await drawer(page).boundingBox()).toEqual({ x: 0, y: 597, width: 834, height: 597 })
  await expectTouchTargets(page)
  await fill(page, 'Position X', '1.5')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1.5')
  await tuckDrawer(page) // its handle closes it, the selection staying
  await expect(drawer(page)).toHaveCount(0)
})

// Portrait-sheet design, rule 4: the 3D view pans once so a selection the sheet would cover sits in the middle of the free part above it.
test('portrait: a box added under the sheet’s edge is panned into the free view above it, once', async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1194 })
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(drawer(page)).toHaveAttribute('data-mode', 'sheet')
  const id = await nodeIdOf(page, 'Box 1')
  const bar = (await page.getByRole('banner').boundingBox())!
  const sheetTop = 597
  const freeTop = bar.y + bar.height
  const freeBottom = sheetTop - 80 // the bottom controls' row over the sheet
  const middle = (freeTop + freeBottom) / 2
  await expect.poll(async () => Math.abs((await screenPointOf(page, id)).y - middle), { message: 'the box is in the middle of the free view' }).toBeLessThan(2)
  const panned = await screenPointOf(page, id)
  expect(Math.abs(panned.x - 834 / 2)).toBeLessThan(2)
  // Tucked away and opened again, the same selection: no second pan.
  await tuckDrawer(page)
  await openDrawer(page)
  await settled(page)
  expect(await screenPointOf(page, id)).toEqual(panned)
})
