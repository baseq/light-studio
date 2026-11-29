import { type Page } from '@playwright/test'
import { test, expect, sceneMenuButton, activate, corruptStoredScene, failedWrites, failStorageWrites, fill, freshNewLayout, press, readStoredScene, storedNodes } from './helpers.js'

const status = (page: Page, text: string) => page.getByText(text, { exact: true })

/**
 * After an edit: the stored scene reaches the expected content (so a stale "Saved" cannot satisfy the test,
 * and the brief "Unsaved changes" state need not be caught), then the indicator says "Saved".
 */
async function expectSavedAfterEdit(page: Page, stored: (nodes: Awaited<ReturnType<typeof storedNodes>>) => boolean) {
  await expect.poll(async () => stored(await storedNodes(page)), { timeout: 15_000 }).toBe(true)
  await expect(status(page, 'Saved')).toBeVisible()
}

test('work survives a reload', async ({ page }) => {
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await press(page, 'Add')
  await press(page, 'Sphere')
  await fill(page, 'Position X', '2')
  await expectSavedAfterEdit(page, (nodes) => nodes.some((n) => n.name === 'Sphere 1' && n.transform.position.x === 2))
  await page.reload()
  await activate(page, page.getByRole('treeitem', { name: 'Sphere 1' }))
  await expect(page.getByLabel('Position X')).toHaveValue('2')
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled() // history is not saved
})

test('a damaged scene opens the recovery dialog and is left untouched', async ({ page }) => {
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await corruptStoredScene(page)
  await page.reload()
  const dialog = page.getByRole('dialog', { name: 'This scene could not be opened' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('The file is not valid scene data.')).toBeVisible()
  expect(await readStoredScene(page)).toBe('{')
  await press(page, 'Start a new scene')
  await expect(page.locator('canvas')).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(await readStoredScene(page)).toBe('{')
})

test('a failed save is reported and can be retried', async ({ page }) => {
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await failStorageWrites(page, true)
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(status(page, 'Not saved')).toBeVisible({ timeout: 15_000 })
  const refused = await failedWrites(page)
  await fill(page, 'Position X', '1') // editing still works
  await expect(page.getByLabel('Position X')).toHaveValue('1')
  await expect.poll(() => failedWrites(page), { timeout: 15_000 }).toBeGreaterThan(refused) // the edit was tried and refused
  await expect(status(page, 'Not saved')).toBeVisible()
  await failStorageWrites(page, false)
  await press(page, 'Retry')
  await expect(status(page, 'Saved')).toBeVisible({ timeout: 15_000 })
})

test('a second tab opens read-only', async ({ context }) => {
  const a = await context.newPage()
  await a.goto('/')
  await expect(status(a, 'Saved')).toBeVisible()
  const b = await context.newPage()
  await b.goto('/')
  await expect(b.getByText('This scene is open in another tab. This tab is read-only.')).toBeVisible()
  await expect(b.getByRole('button', { name: 'Add' })).toBeDisabled()
  await expect(b.getByText('Saved', { exact: true })).toBeHidden()
})

test('new, rename, open and delete scenes', async ({ page }) => {
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()

  // New scene, with a box in it, renamed.
  await press(page, 'Scene menu')
  await press(page, 'New scene')
  // The New scene dialog (M3 Task 5b): its default size.
  await press(page, 'Create')
  await expect(sceneMenuButton(page)).toContainText('Untitled scene')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1' })).toBeVisible()
  await press(page, 'Scene menu')
  await press(page, 'Rename')
  await expect(page.getByRole('dialog', { name: 'Rename scene' })).toBeVisible()
  await page.getByLabel('Scene name').fill('Kitchen')
  await press(page, 'Save name')
  await expect(page.getByRole('dialog', { name: 'Rename scene' })).toBeHidden()
  await expect(sceneMenuButton(page)).toContainText('Kitchen')

  // Switch back to the first scene: it has no box.
  await press(page, 'Scene menu')
  await press(page, 'Open…')
  await expect(page.getByRole('button', { name: 'Open Kitchen' })).toBeVisible()
  await press(page, 'Open Untitled scene')
  await expect(sceneMenuButton(page)).toContainText('Untitled scene')
  await expect(page.getByRole('treeitem', { name: 'Box 1' })).toHaveCount(0)

  // Kitchen kept its box and its new name.
  await press(page, 'Scene menu')
  await press(page, 'Open…')
  await press(page, 'Open Kitchen')
  await expect(page.getByRole('treeitem', { name: 'Box 1' })).toBeVisible()

  // Delete asks first; cancelling keeps the scene.
  await press(page, 'Scene menu')
  await press(page, 'Delete scene')
  const dialog = page.getByRole('dialog', { name: 'Delete this scene?' })
  await expect(dialog).toContainText('Kitchen')
  await press(page, 'Cancel')
  await expect(dialog).toBeHidden()
  await expect(sceneMenuButton(page)).toContainText('Kitchen')

  await press(page, 'Scene menu')
  await press(page, 'Delete scene')
  await press(page, 'Delete')
  await expect(sceneMenuButton(page)).toContainText('Untitled scene')
  await press(page, 'Scene menu')
  await press(page, 'Open…')
  await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(1)
})

test('in the new layout, the Rename and Delete dialogs open at page level, wholly inside the viewport (review I-1)', async ({ page }) => {
  await freshNewLayout(page)
  const viewport = page.viewportSize()!
  for (const [item, title] of [['Rename', 'Rename scene'], ['Delete scene', 'Delete this scene?']] as const) {
    await press(page, 'Scene menu')
    await press(page, item)
    const dialog = page.getByRole('dialog', { name: title, exact: true })
    await expect(dialog).toBeVisible()
    for (const box of [await dialog.boundingBox(), await dialog.getByRole('heading', { name: title, exact: true }).boundingBox()]) {
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
    }
    // At page level: the dialog's backdrop is a child of the body, not of the scene pill.
    expect(await dialog.evaluate((el) => el.parentElement?.parentElement === document.body)).toBe(true)
    await activate(page, dialog.getByRole('button', { name: 'Cancel', exact: true }))
    await expect(dialog).toHaveCount(0)
  }
})
