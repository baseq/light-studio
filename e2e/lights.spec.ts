import { expect, test, type Page } from '@playwright/test'
import { distinctPixelColours, fill, luminanceAt, nodeIdOf, pixelColour, press, readStoredScene, screenPointOf, tapNode } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const pressed = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

type Stage = { plane: string; point: { x: number; y: number } }

/** A white plane facing +Z with its centre at (0, 1, 0), then a light added from `preset` and moved to (0, 1, z). */
async function stage(page: Page, preset: string, z: number, whitePlane = true): Promise<Stage> {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Plane')
  await fill(page, 'Position Y', '1')
  if (whitePlane) await field(page, 'Colour').fill('#ffffff')
  const plane = await nodeIdOf(page, 'Plane 1')
  await press(page, 'Add')
  await press(page, preset)
  await fill(page, 'Position Y', '1')
  await fill(page, 'Position Z', String(z))
  return { plane, point: await screenPointOf(page, plane) }
}

async function measure(page: Page, p: { x: number; y: number }): Promise<number> {
  const l = await luminanceAt(page, p)
  test.skip(l === null, 'float render targets are unavailable in this browser')
  return l as number
}

function watchConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test('adding a light switches to Lit view and lights the scene', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Plane')
  await fill(page, 'Position Y', '1')
  await expect(pressed(page, 'Layout')).toHaveAttribute('aria-pressed', 'true')
  const plane = await nodeIdOf(page, 'Plane 1')
  const point = await screenPointOf(page, plane)
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  await expect(pressed(page, 'Lit')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('treeitem', { name: 'Practical bulb 1', exact: true })).toBeVisible()
  await fill(page, 'Position Y', '1')
  await fill(page, 'Position Z', '1')
  expect(await measure(page, point)).toBeGreaterThan(0)
  await press(page, 'Undo') // the Position Z edit
  await press(page, 'Undo') // the Position Y edit
  await press(page, 'Undo') // the light
  await expect(page.getByRole('treeitem', { name: 'Practical bulb 1', exact: true })).toHaveCount(0)
})

test('illuminance follows the inverse-square law', async ({ page }) => {
  const { point } = await stage(page, 'Fresnel spot', 2)
  const near = await measure(page, point)
  expect(near).toBeGreaterThan(0)
  await fill(page, 'Position Z', '4')
  const far = await measure(page, point)
  expect(far).toBeGreaterThan(0)
  expect(near / far).toBeGreaterThan(4 * 0.98)
  expect(near / far).toBeLessThan(4 * 1.02)
})

test('a narrower spot cone is brighter at its centre', async ({ page }) => {
  const { point } = await stage(page, 'Fresnel spot', 2)
  await fill(page, 'Cone angle value', '60')
  const wide = await measure(page, point)
  await fill(page, 'Cone angle value', '10')
  const narrow = await measure(page, point)
  expect(narrow).toBeGreaterThan(wide * 2)
})

test('warm and cool lights tint a grey surface', async ({ page }) => {
  const { point } = await stage(page, 'Fresnel spot', 2, false)
  await fill(page, 'Output (lumens) value', '300')
  await fill(page, 'Colour temperature value', '3200')
  await expect.poll(async () => { const [r, , b] = await pixelColour(page, point); return r - b }).toBeGreaterThan(10)
  await fill(page, 'Colour temperature value', '9000')
  await expect.poll(async () => { const [r, , b] = await pixelColour(page, point); return b - r }).toBeGreaterThan(5)
})

test('a soft box lights the side it faces and not the other', async ({ page }) => {
  const { point } = await stage(page, 'Large soft box', 1)
  const facing = await measure(page, point)
  expect(facing).toBeGreaterThan(0)
  await fill(page, 'Rotation Y', '180')
  const away = await measure(page, point)
  expect(away).toBeLessThan(facing * 0.01)
})

const intact = (page: Page) => expect.poll(() => distinctPixelColours(page, page.locator('canvas'))).toBeGreaterThan(8)

test('extreme spot values never blank the frame', async ({ page }) => {
  const errors = watchConsoleErrors(page)
  await stage(page, 'Fresnel spot', 2)
  // The slider's minimum stands for "intensity 0": the controls do not go lower than 1 lm.
  for (const [label, value] of [['Output (lumens) value', '1'], ['Output (lumens) value', '200000'], ['Cone angle value', '2'], ['Cone angle value', '160'], ['Colour temperature value', '2000'], ['Colour temperature value', '10000']] as const) {
    await fill(page, label, value)
    await intact(page)
  }
  await page.getByLabel('On', { exact: true }).uncheck()
  await intact(page)
  expect(errors).toEqual([])
})

test('extreme soft box values never blank the frame', async ({ page }) => {
  const errors = watchConsoleErrors(page)
  await stage(page, 'Small LED panel', 1)
  for (const [label, value] of [['Width value', '0.05'], ['Height value', '0.05'], ['Output (lumens) value', '1'], ['Output (lumens) value', '200000'], ['Colour temperature value', '2000'], ['Colour temperature value', '10000']] as const) {
    await fill(page, label, value)
    await intact(page)
  }
  expect(errors).toEqual([])
})

test('a light is selected by tapping its helper, and has no scale mode', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Scale')
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  const light = await nodeIdOf(page, 'Practical bulb 1')
  await expect(pressed(page, 'Scale')).toBeDisabled() // the new light is selected
  await tapNode(page, await nodeIdOf(page, 'Box 1'))
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  await expect(pressed(page, 'Scale')).toBeEnabled()
  await tapNode(page, light)
  await expect(field(page, 'Name')).toHaveValue('Practical bulb 1')
  await expect(pressed(page, 'Scale')).toBeDisabled()
  await expect(field(page, 'Scale X')).toHaveCount(0)
  // Hiding the light leaves it in the hierarchy.
  await page.getByLabel('Visible', { exact: true }).uncheck()
  await expect(page.getByRole('treeitem', { name: 'Practical bulb 1', exact: true })).toBeVisible()
})

test('light edits are one undo step each and survive a reload', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await fill(page, 'Output (lumens) value', '5000')
  await fill(page, 'Cone angle value', '25')
  await press(page, 'Undo')
  await expect(field(page, 'Cone angle value')).toHaveValue('30')
  await expect(field(page, 'Output (lumens) value')).toHaveValue('5000')
  await press(page, 'Redo')
  await press(page, '6500 K')
  await expect(field(page, 'Colour temperature value')).toHaveValue('6500')
  await press(page, 'Undo')
  await expect(field(page, 'Colour temperature value')).toHaveValue('3200')
  await press(page, 'Redo')
  await expect
    .poll(async () => {
      try {
        const nodes = Object.values(JSON.parse(await readStoredScene(page)).nodes as Record<string, Record<string, unknown>>)
        const l = nodes.find((n) => n.kind === 'light')
        return l && [l.intensity, l.coneDeg, l.colorKelvin]
      } catch {
        return null // the file is being written
      }
    })
    .toEqual([5000, 25, 6500])
  await page.reload()
  await expect(pressed(page, 'Lit')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('treeitem', { name: 'Fresnel spot 1' }).click()
  await expect(field(page, 'Output (lumens) value')).toHaveValue('5000')
  await expect(field(page, 'Cone angle value')).toHaveValue('25')
  await expect(field(page, 'Colour temperature value')).toHaveValue('6500')
})
