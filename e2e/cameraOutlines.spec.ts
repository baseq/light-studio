import type { Page } from '@playwright/test'
import { test, expect, addFromAddButton, inStage, nodeIdOf, selectNode } from './helpers.js'

const outlineShown = (page: Page, id: string) =>
  page.evaluate((n) => (window as unknown as { __lightStudioE2E: { cameraOutlineShown(id: string): boolean | null } }).__lightStudioE2E.cameraOutlineShown(n), id)

// UX review p2: every camera's field-of-view outline cluttered the set in every stage.
test('a camera’s outline shows in the Camera stage; in Set only while the camera is selected', async ({ page }) => {
  await page.goto('/?e2e')
  await inStage(page, 'camera')
  await addFromAddButton(page, 'Camera')
  const cam = await nodeIdOf(page, 'Camera 1')
  await expect.poll(() => outlineShown(page, cam)).toBe(true)
  await inStage(page, 'set')
  await addFromAddButton(page, 'Box') // the box is selected now, not the camera
  await expect.poll(() => outlineShown(page, cam)).toBe(false)
  await selectNode(page, 'Camera 1')
  await expect.poll(() => outlineShown(page, cam)).toBe(true)
  await inStage(page, 'light')
  await selectNode(page, 'Box 1')
  await expect.poll(() => outlineShown(page, cam)).toBe(false)
})
