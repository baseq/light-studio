import { expect, test, type Page } from '@playwright/test'
import { activate, fill, press } from './helpers.js'

// A portrait tablet: below 1024 px the side panels become drawers opened from the toolbar.
test.use({ viewport: { width: 834, height: 1194 }, hasTouch: true })

const hierarchy = (page: Page) => page.getByRole('complementary', { name: 'Hierarchy panel', exact: true })
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector panel', exact: true })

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

test('portrait drawers: closed by default, open from the toolbar, select and edit, 44 px targets', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(hierarchy(page)).toHaveCount(0)
  await expect(inspector(page)).toHaveCount(0)
  await expectTouchTargets(page)

  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sphere')

  await press(page, 'Hierarchy')
  await expect(hierarchy(page)).toBeVisible()
  await expect(inspector(page)).toHaveCount(0)
  await expectTouchTargets(page)
  await activate(page, hierarchy(page).getByRole('treeitem', { name: 'Box 1', exact: true }))
  await press(page, 'Close panel')
  await expect(hierarchy(page)).toHaveCount(0)

  await press(page, 'Inspector')
  await expect(inspector(page)).toBeVisible()
  await expect(inspector(page).getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await expectTouchTargets(page)
  await fill(page, 'Position X', '1.5')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1.5')
  await press(page, 'Inspector') // the toolbar button closes its own drawer too
  await expect(inspector(page)).toHaveCount(0)
})
