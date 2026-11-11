import { expect, test, type Page } from '@playwright/test'
import { corruptStoredScene, failStorageWrites, fill, press, readStoredScene } from './helpers.js'

const status = (page: Page, text: string) => page.getByText(text, { exact: true })

/** After an edit: the indicator leaves "Saved" (so a stale "Saved" cannot satisfy the test), then returns. */
async function expectSavedAfterEdit(page: Page) {
  await expect(status(page, 'Unsaved changes')).toBeVisible()
  await expect(status(page, 'Saved')).toBeVisible({ timeout: 15_000 })
}

test('work survives a reload', async ({ page }) => {
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await press(page, 'Add')
  await press(page, 'Sphere')
  await fill(page, 'Position X', '2')
  await expectSavedAfterEdit(page)
  await page.reload()
  await page.getByRole('treeitem', { name: 'Sphere 1' }).click()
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
  await fill(page, 'Position X', '1') // editing still works
  await expect(page.getByLabel('Position X')).toHaveValue('1')
  await expect(status(page, 'Unsaved changes')).toBeVisible()
  await expect(status(page, 'Not saved')).toBeVisible({ timeout: 15_000 })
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
  await expect(page.getByRole('button', { name: 'Scene menu' })).toContainText('Untitled scene')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1' })).toBeVisible()
  await press(page, 'Scene menu')
  await press(page, 'Rename')
  await expect(page.getByRole('dialog', { name: 'Rename scene' })).toBeVisible()
  await page.getByLabel('Scene name').fill('Kitchen')
  await press(page, 'Save name')
  await expect(page.getByRole('dialog', { name: 'Rename scene' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Scene menu' })).toContainText('Kitchen')

  // Switch back to the first scene: it has no box.
  await press(page, 'Scene menu')
  await press(page, 'Open…')
  await expect(page.getByRole('button', { name: 'Open Kitchen' })).toBeVisible()
  await press(page, 'Open Untitled scene')
  await expect(page.getByRole('button', { name: 'Scene menu' })).toContainText('Untitled scene')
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
  await expect(page.getByRole('button', { name: 'Scene menu' })).toContainText('Kitchen')

  await press(page, 'Scene menu')
  await press(page, 'Delete scene')
  await press(page, 'Delete')
  await expect(page.getByRole('button', { name: 'Scene menu' })).toContainText('Untitled scene')
  await press(page, 'Scene menu')
  await press(page, 'Open…')
  await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(1)
})
