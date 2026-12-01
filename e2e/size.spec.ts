import { type Page } from '@playwright/test'
import { test, expect, addFromAddButton, dragGizmoHandle, fill, freshNewLayout, nodeIdNamed, press, screenAxisOf, settled } from './helpers.js'

// Sizes in metres (docs/superpowers/specs/2026-12-01-size-in-metres-design.md): a prop is sized by Width, Depth and Height, and a typed size
// or a Scale-handle drag keeps its lowest point where it was, so a resized box stays on the floor.

type World = { x: number; y: number; z: number }
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const worldBox = (page: Page, id: string) =>
  page.evaluate((i) => (window as unknown as { __lightStudioE2E: { nodeWorldBox(id: string): { min: World; max: World } | null } }).__lightStudioE2E.nodeWorldBox(i), id)

test('the review’s table: Width 1.6, Depth 0.8, Height 0.75 gives a 1.6 × 0.75 × 0.8 m box resting on the floor', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  await expect(page.getByText('Size (m)', { exact: true })).toBeVisible()
  await fill(page, 'Width', '1.6')
  await fill(page, 'Depth', '0.8')
  await fill(page, 'Height', '0.75')
  const id = await nodeIdNamed(page, 'Box 1')
  await expect.poll(async () => (await worldBox(page, id))!.max.y).toBeCloseTo(0.75, 3)
  const b = (await worldBox(page, id))!
  expect(b.min.y).toBeCloseTo(0, 3)
  expect(b.max.x - b.min.x).toBeCloseTo(1.6, 3)
  expect(b.max.z - b.min.z).toBeCloseTo(0.8, 3)
  await expect(field(page, 'Height')).toHaveValue('0.75')
})

test('a Scale-handle drag on Y keeps a box’s bottom on the floor, in one undo step', async ({ page }) => {
  await freshNewLayout(page)
  await addFromAddButton(page, 'Box')
  const id = await nodeIdNamed(page, 'Box 1')
  await press(page, 'Scale')
  await settled(page)
  const up = await screenAxisOf(page, id, 'y')
  await dragGizmoHandle(page, id, 'Y', { dx: up.x * 100, dy: up.y * 100 })
  await expect.poll(async () => Number(await field(page, 'Height').inputValue())).toBeGreaterThan(1.05)
  const b = (await worldBox(page, id))!
  expect(b.min.y).toBeCloseTo(0, 3)
  expect(b.max.y).toBeGreaterThan(1.05)
  await press(page, 'Undo')
  await expect(field(page, 'Height')).toHaveValue('1')
  expect((await worldBox(page, id))!.min.y).toBeCloseTo(0, 3)
})
