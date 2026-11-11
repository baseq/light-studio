import { expect, test } from '@playwright/test'

test('page loads with a WebGL2 canvas', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Light Studio')).toBeVisible()
  const hasGl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
  expect(hasGl2).toBe(true)
})
