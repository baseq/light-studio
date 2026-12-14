import type { Page } from '@playwright/test'
import { test, expect, activate, press } from './helpers.js'

const viewRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name, exact: true })

// UX review p4: the plan's objects had no names; only the selected one's turn handle did.
test('in the plan, an object is found by its name and selected through it', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await page.keyboard.press('Escape')
  await activate(page, viewRadio(page, 'Plan'))
  await expect(viewRadio(page, 'Plan')).toHaveAttribute('aria-checked', 'true')
  const box = page.getByRole('button', { name: 'Box 1', exact: true })
  await expect(box).toHaveCount(1)
  // Not selected yet (a tap on empty floor clears what the add selected), so the Enter below is what selects it.
  await page.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(box).toHaveAttribute('aria-pressed', 'false')
  await box.focus()
  await page.keyboard.press('Enter')
  await expect(box).toHaveAttribute('aria-pressed', 'true')
})
