import type { Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, inStage, press } from './helpers.js'
import { labelTextPx } from '../src/core/view/planLabels.js'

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

// Old minor F1: a label's box was the character count times 7.2 px, too narrow for a name in capitals, which then ran over its neighbour.
test('a plan label is never drawn wider than the box it is placed by', async ({ page }) => {
  await page.goto('/?e2e')
  await inStage(page, 'light')
  await addFromAddButton(page, 'Fresnel spot')
  await page.keyboard.press('Escape')
  await activate(page, viewRadio(page, 'Plan'))
  const label = page.locator('text[data-label]').filter({ hasText: 'Fresnel spot 1' })
  await expect(label).toHaveCount(1)
  const names = ['KEY LIGHT', 'MAIN WALL', 'GOBO BOOM', 'DOOR', 'QUOD CHONG', 'WWW MMM', 'Box 1', 'Fresnel spot 12', 'mmm www', 'Key light (rim) 3', '30° beam', '40° view']
  // Each name drawn as the plan draws a label (the same element and font), measured by the browser.
  const drawn = await label.evaluate((el, texts) => {
    const copy = el.cloneNode() as SVGTextElement
    el.parentNode!.appendChild(copy)
    const widths = texts.map((t) => {
      copy.textContent = t
      // An angle is drawn bold.
      copy.setAttribute('font-weight', t.includes('°') ? '700' : '600')
      return copy.getBBox().width
    })
    copy.remove()
    return widths
  }, names)
  names.forEach((name, i) => expect(drawn[i], name).toBeLessThanOrEqual(labelTextPx(name)))
})
