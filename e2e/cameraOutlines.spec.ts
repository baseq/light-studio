import type { Page } from '@playwright/test'
import { test, expect, addFromAddButton, inStage, nodeIdOf, selectNode } from './helpers.js'

type Hook = { cameraOutlineShown(id: string): boolean | null; activeCameraId(): string | null }
const e2e = () => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E
const outlineShown = (page: Page, id: string) => page.evaluate(`(${e2e})().cameraOutlineShown(${JSON.stringify(id)})`) as Promise<boolean | null>
const activeCameraId = (page: Page) => page.evaluate(`(${e2e})().activeCameraId()`) as Promise<string | null>
const selectedName = (page: Page) => page.getByLabel('Name', { exact: true }).inputValue().catch(() => null)

// UX review p2: every camera's field-of-view outline cluttered the set in every stage. The camera-outlines design: every camera's in the
// Camera stage; in Set the selected camera's; in Light the selected and the active camera's.
test('camera outlines: all in the Camera stage; the selected one in Set; the selected and the active one in Light', async ({ page }) => {
  await page.goto('/?e2e')
  await inStage(page, 'camera')
  await addFromAddButton(page, 'Camera')
  await addFromAddButton(page, 'Camera')
  const [one, two] = [await nodeIdOf(page, 'Camera 1'), await nodeIdOf(page, 'Camera 2')]
  const active = await activeCameraId(page)
  expect([one, two]).toContain(active)
  const other = active === one ? two : one
  await inStage(page, 'set')
  await addFromAddButton(page, 'Box') // the box is selected now, no camera
  expect(await selectedName(page)).toBe('Box 1')
  await expect.poll(() => outlineShown(page, one)).toBe(false)
  await expect.poll(() => outlineShown(page, two)).toBe(false)
  // The Camera stage with a box selected: every camera's, the unselected ones included.
  await inStage(page, 'camera')
  await expect.poll(() => outlineShown(page, one)).toBe(true)
  await expect.poll(() => outlineShown(page, two)).toBe(true)
  await inStage(page, 'set')
  await selectNode(page, active === one ? 'Camera 2' : 'Camera 1')
  await expect.poll(() => outlineShown(page, other)).toBe(true)
  await expect.poll(() => outlineShown(page, active!)).toBe(false)
  await inStage(page, 'light')
  await selectNode(page, 'Box 1')
  await expect.poll(() => outlineShown(page, active!)).toBe(true)
  await expect.poll(() => outlineShown(page, other)).toBe(false)
})
