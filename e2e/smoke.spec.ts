import { expect, test } from './helpers.js'

test('page loads with a WebGL2 canvas', async ({ page }) => {
  await page.goto('/')
  // The stage screen has no title bar: the page's title names the app, and the stage switch shows the screen is up.
  await expect(page).toHaveTitle('Light Studio')
  await expect(page.getByRole('radiogroup', { name: 'Stage', exact: true })).toBeVisible()
  const hasGl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
  expect(hasGl2).toBe(true)
})
