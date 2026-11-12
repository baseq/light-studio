import { expect, test, type Page } from '@playwright/test'
import { canvasRectsSeen, corruptStoredScene, displayFrames, lastOpenedSceneId, press, storedSceneFiles, tapAt, watchCanvasRect, fill } from './helpers.js'

const status = (page: Page, text: string) => page.getByText(text, { exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Taps an empty corner of the canvas, which is outside every menu. */
async function tapOutside(page: Page) {
  const b = (await page.locator('canvas').boundingBox())!
  await tapAt(page, { x: b.x + b.width - 30, y: b.y + b.height - 30 })
}

test.describe('menus close on an outside tap and on Escape', () => {
  test('the Add menu', async ({ page }) => {
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await press(page, 'Add')
    await expect(button(page, 'Box')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button(page, 'Box')).toBeHidden()
    await expect(button(page, 'Add')).toHaveAttribute('aria-expanded', 'false')
    await press(page, 'Add')
    await expect(button(page, 'Box')).toBeVisible()
    await tapOutside(page)
    await expect(button(page, 'Box')).toBeHidden()
  })

  test('the Scene menu and its list', async ({ page }) => {
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await press(page, 'Scene menu')
    await expect(button(page, 'New scene')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button(page, 'New scene')).toBeHidden()
    await press(page, 'Scene menu')
    await press(page, 'Open…')
    await expect(button(page, 'Back')).toBeVisible()
    await tapOutside(page)
    await expect(button(page, 'Back')).toBeHidden()
    await expect(button(page, 'Scene menu')).toHaveAttribute('aria-expanded', 'false')
  })

  test('the Environment panel', async ({ page }) => {
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    const panel = page.getByRole('region', { name: 'Environment panel' })
    await press(page, 'Environment')
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await press(page, 'Environment')
    await expect(panel).toBeVisible()
    await tapOutside(page)
    await expect(panel).toBeHidden()
  })
})

test('a damaged scene can be deleted from the recovery dialog, after a confirmation naming it', async ({ page }) => {
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  const damagedId = (await lastOpenedSceneId(page))!
  await corruptStoredScene(page)
  await page.reload()
  const dialog = page.getByRole('dialog', { name: 'This scene could not be opened' })
  await expect(dialog).toBeVisible()
  await press(page, 'Delete this scene')
  const confirm = page.getByRole('dialog', { name: 'Delete this scene?' })
  await expect(confirm).toContainText('Untitled scene') // the title from the stored summary; the id only when there is none
  await press(page, 'Cancel')
  await expect(dialog).toBeVisible()
  expect(await storedSceneFiles(page)).toContain(`${damagedId}.scene.json`)

  await press(page, 'Delete this scene')
  await press(page, 'Delete')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(status(page, 'Saved')).toBeVisible()
  const files = (await storedSceneFiles(page)).filter((f) => f.endsWith('.scene.json'))
  expect(files).not.toContain(`${damagedId}.scene.json`)
  expect(files).toHaveLength(1) // a new scene took its place
  expect(await lastOpenedSceneId(page)).not.toBe(damagedId)
})

test('the read-only banner has Reload, which opens the scene for editing once the other tab is gone', async ({ context }) => {
  const a = await context.newPage()
  await a.goto('/')
  await expect(status(a, 'Saved')).toBeVisible()
  const b = await context.newPage()
  await b.goto('/')
  await expect(b.getByText('This scene is open in another tab. This tab is read-only.')).toBeVisible()
  await press(b, 'Reload')
  await expect(b.getByText('This scene is open in another tab. This tab is read-only.')).toBeVisible() // still held
  await a.close()
  await expect(button(b, 'Reload')).toBeVisible()
  await press(b, 'Reload')
  await expect(status(b, 'Saved')).toBeVisible()
  await expect(button(b, 'Add')).toBeEnabled()
  await expect(button(b, 'Reload')).toBeHidden()
})

test('"Opening your scene…" shows while storage opens, in the save status place, and is gone after', async ({ page }) => {
  await page.addInitScript(() => {
    const real = StorageManager.prototype.getDirectory
    StorageManager.prototype.getDirectory = function (this: StorageManager) {
      return new Promise<void>((r) => setTimeout(r, 1500)).then(() => real.call(this))
    }
  })
  await page.goto('/')
  const opening = status(page, 'Opening your scene…')
  await expect(opening).toBeVisible()
  expect(await page.locator('[data-slot="save-indicator"]').getByText('Opening your scene…').count()).toBe(1)
  await expect(status(page, 'Saved')).toBeVisible({ timeout: 15_000 })
  await expect(opening).toBeHidden()
})

test.describe('the canvas does not move', () => {
  test('from the first paint of the app shell to a second after boot completes', async ({ page }) => {
    await watchCanvasRect(page)
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await displayFrames(page, 60)
    const seen = await canvasRectsSeen(page)
    expect(seen).toHaveLength(1)
    expect(seen[0]![2]).toBeGreaterThan(300) // it was never the 300 by 150 default
    expect(seen[0]![3]).toBeGreaterThan(150)
  })

  test('when the save status text changes, when an object is selected and when a notice appears', async ({ page, context }) => {
    await watchCanvasRect(page)
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await displayFrames(page, 30)
    await press(page, 'Add')
    await press(page, 'Box') // the status goes to Unsaved changes, Saving…, Saved; the box is selected
    await fill(page, 'Position X', '1')
    await expect(status(page, 'Saved')).toBeVisible()
    await displayFrames(page, 30)
    expect(await canvasRectsSeen(page)).toHaveLength(1)

    // A second tab opens read-only: its notice appears after boot and must not move the canvas.
    const b = await context.newPage()
    await watchCanvasRect(b)
    await b.goto('/')
    await expect(b.getByText('This scene is open in another tab. This tab is read-only.')).toBeVisible()
    await displayFrames(b, 30)
    expect(await canvasRectsSeen(b)).toHaveLength(1)
  })
})
