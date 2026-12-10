import { test, expect, activate, addFromAddButton, freshNewLayout, transformBar } from './helpers.js'

// An open ring hides the Transform bar (docs/superpowers/specs/2026-12-10-ring-hides-transform-bar-design.md, UX review m7).

test('the Add ring hides the Transform bar while it is open; Escape brings the bar back', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await expect(transformBar(page)).toBeVisible()
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await expect(page.getByRole('menu', { name: 'Add', exact: true })).toBeVisible()
  await expect(transformBar(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: 'Add', exact: true })).toHaveCount(0)
  await expect(transformBar(page)).toBeVisible()
})
