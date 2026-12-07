import { type Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, fill, freshNewLayout, settled } from './helpers.js'

// Brightness in stops (docs/superpowers/specs/2026-12-07-brightness-in-stops-design.md): stop buttons under Output, and what a meter at the
// light's target reads.

const radio = (page: Page, group: 'Stage' | 'View', name: string) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const output = (page: Page) => page.getByLabel('Output (lumens) value', { exact: true })
const reading = (page: Page) => page.getByRole('status', { name: 'At target', exact: true })

test('+1 stop doubles a new spot’s output, and the drawer reads the lux and f-stop at the table it aims at', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await fill(page, 'Height', '0.75')
  await activate(page, radio(page, 'Stage', 'Camera'))
  await addFromAddButton(page, 'Camera')
  await activate(page, radio(page, 'Stage', 'Light'))
  await addFromAddButton(page, 'Fresnel spot')
  await settled(page)
  const before = Number(await output(page).inputValue())
  await expect(reading(page)).toHaveText(/^[\d.]+ lux · (f\/[\d.]+( [⅓⅔])?|under f\/1|over f\/128)$/)
  const first = await reading(page).textContent()
  await activate(page, page.getByRole('button', { name: '+1 stop', exact: true }))
  await expect.poll(async () => Number(await output(page).inputValue())).toBeCloseTo(before * 2, 0)
  // Twice the light: the reading changes (one stop is three thirds), and the camera's settings are named.
  await expect(reading(page)).not.toHaveText(first!)
  await expect(page.getByText(/^For Camera 1: ISO \d+, 1\/\d+ s, (no ND|[\d.]+ stops ND)\. This light alone, no bounce\.$/)).toBeVisible()
})
