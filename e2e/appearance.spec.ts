import type { Locator, Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, inStage, pixelColour, press, sceneMenuButton } from './helpers.js'

// UX review p5 (dark-appearance design): the app follows the device's dark mode, and the scene menu's Appearance can hold it light or dark.

type Point = { x: number; y: number }
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
const viewRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View', exact: true }).getByRole('radio', { name, exact: true })

/** R + G + B (0-765) of an element's computed colour property, resolved through the theme's variables by painting it in a canvas. */
const shade = (el: Locator, property: 'backgroundColor' | 'stroke' | 'fill') =>
  el.evaluate((e, p) => {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const x = c.getContext('2d')!
    x.fillStyle = getComputedStyle(e)[p as 'fill']
    x.fillRect(0, 0, 1, 1)
    const d = x.getImageData(0, 0, 1, 1).data
    return d[0]! + d[1]! + d[2]!
  }, property)

/** The interface's surfaces: the page behind the bars, and the scene menu's panel (the popover colour menus and drawers share). */
const page_ = (page: Page) => page.locator('body')
const menuPanel = (page: Page) => page.getByRole('radiogroup', { name: 'Appearance' }).locator('xpath=ancestor::div[contains(@class, "bg-popover")]')
/** The plan's paper, a real pixel on the floor between grid lines, away from any object. */
const paper = async (page: Page) => (await pixelColour(page, await call<Point>(page, 'planPointAtWorld', { x: -2.47, y: 0, z: 2.53 }))).reduce((a, b) => a + b, 0)
const label = (page: Page) => page.locator('text[data-label]').filter({ hasText: 'Fresnel spot 1' })

async function chooseAppearance(page: Page, name: 'Automatic' | 'Light' | 'Dark', panel?: (shade: number) => void) {
  await press(page, 'Scene menu')
  if (panel) panel(await shade(menuPanel(page), 'backgroundColor'))
  await activate(page, page.getByRole('radiogroup', { name: 'Appearance' }).getByRole('radio', { name, exact: true }))
  await page.keyboard.press('Escape')
  await expect(sceneMenuButton(page)).toHaveAttribute('aria-expanded', 'false')
}

test('dark on a dark device (page, menus, plan paper, plan labels); Light holds it light across a reload; Automatic follows the device again', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?e2e')
  await inStage(page, 'light')
  await addFromAddButton(page, 'Fresnel spot')
  await page.keyboard.press('Escape')
  await activate(page, viewRadio(page, 'Plan'))
  await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
  await expect.poll(() => shade(page_(page), 'backgroundColor')).toBeLessThan(200)
  await expect.poll(() => paper(page)).toBeLessThan(150)
  await expect.poll(() => shade(label(page), 'stroke')).toBeLessThan(150)
  await expect.poll(() => shade(label(page), 'fill')).toBeGreaterThan(600)
  // The outside tint's strength is a theme variable in an SVG attribute too: resolved (not dropped, which would paint it solid black).
  await expect.poll(() => page.getByTestId('plan-bounds-tint').evaluate((e) => Number(getComputedStyle(e).fillOpacity))).toBeCloseTo(0.35, 2)

  // The menu's panel is dark too (seen as the menu opens, before Light is chosen).
  await chooseAppearance(page, 'Light', (s) => expect(s).toBeLessThan(200))
  await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
  await expect.poll(() => shade(page_(page), 'backgroundColor')).toBeGreaterThan(700)
  await expect.poll(() => paper(page)).toBeGreaterThan(650)
  await expect.poll(() => shade(label(page), 'stroke')).toBeGreaterThan(650)

  await page.reload()
  await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
  await chooseAppearance(page, 'Automatic')
  await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
  // The device turns light (sunrise): Automatic follows at once.
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
})
