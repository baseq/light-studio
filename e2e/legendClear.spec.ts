import { type Locator, type Page } from '@playwright/test'
import { test, expect, activate, addFromAddButton, freshNewLayout, isOn, press, settled, transformBar } from './helpers.js'

// The false-colour legend clear of the screen's controls (docs/superpowers/specs/2026-12-09-legend-clear-design.md, UX review m6).

type Rect = { x: number; y: number; width: number; height: number }
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E[m as string]!(...(a as unknown[])), [method, args] as const) as Promise<T>
const radio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Stage', exact: true }).getByRole('radio', { name, exact: true })
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const box = async (l: Locator) => (await l.boundingBox())!

test('with false colour on, the legend is under no control: not the Add button, the Fine and Snap bar, the small plan or the drawer', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await activate(page, radio(page, 'Camera'))
  await addFromAddButton(page, 'Camera')
  await settled(page)
  if ((await call<string>(page, 'cameraPipeline')) !== 'linear') return test.skip(true, 'no linear camera pipeline: no false colour')
  if (!(await isOn(page, 'False colour'))) await press(page, 'False colour')
  await expect.poll(() => isOn(page, 'False colour')).toBe(true)
  await settled(page)
  const legend = page.getByRole('region', { name: 'False colour legend', exact: true })
  await expect(legend).toBeVisible()
  const l = await box(legend)
  // Its last line (the help) is inside it too: the legend's content is not cut.
  const help = await box(legend.locator('p'))
  expect(help.y + help.height).toBeLessThanOrEqual(l.y + l.height + 1)
  expect(overlaps(l, await box(page.getByRole('button', { name: 'Add', exact: true })))).toBe(false)
  await expect(transformBar(page)).toBeVisible()
  expect(overlaps(l, await box(transformBar(page)))).toBe(false)
  const views = await call<{ editor: Rect | null; inset: string | null }>(page, 'viewRects')
  if (views.inset === 'editor') expect(overlaps(l, views.editor!)).toBe(false)
  const drawer = page.getByRole('dialog')
  if (await drawer.count()) for (const d of await drawer.all()) if (await d.isVisible()) expect(overlaps(l, await box(d))).toBe(false)
  // Below the top bar.
  const bar = await box(page.getByRole('radiogroup', { name: 'Stage', exact: true }))
  expect(l.y).toBeGreaterThanOrEqual(bar.y + bar.height)
})
