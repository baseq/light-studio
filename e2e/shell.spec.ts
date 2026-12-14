import { type Page } from '@playwright/test'
import { test, expect, activate, addRing, atRest, canvasRectsSeen, corruptStoredScene, displayFrames, dragEmptyArea, fill, inStage, lastOpenedSceneId, nodeIdOf, openObjects, press, ringItem, sceneMenuButton, screenPointOf, selectedName, storedSceneFiles, tapAt, watchCanvasRect } from './helpers.js'

const status = (page: Page, text: string) => page.getByText(text, { exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Taps an empty corner of the canvas (bottom left: clear of the top bar, the drawer and the Add button), which is outside every menu. */
async function tapOutside(page: Page) {
  const b = (await page.locator('canvas').boundingBox())!
  await tapAt(page, { x: b.x + 30, y: b.y + b.height - 30 })
}

/** Opens the Add button's ring (of the stage the screen is in). */
async function openAdd(page: Page) {
  await activate(page, button(page, 'Add'))
  await expect(addRing(page)).toBeVisible()
}

/** The open add ring's item `name`. */
const addItem = (page: Page, name: string) => ringItem(addRing(page), name)

test.describe('menus close on an outside tap and on Escape', () => {
  test('the Add ring', async ({ page }) => {
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await openAdd(page)
    await expect(button(page, 'Add')).toHaveAttribute('aria-expanded', 'true')
    await expect(addItem(page, 'Box')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(addRing(page)).toHaveCount(0)
    await expect(button(page, 'Add')).toHaveAttribute('aria-expanded', 'false')
    await expect(button(page, 'Add')).toBeFocused()
    await openAdd(page)
    await expect(addItem(page, 'Box')).toBeVisible()
    await tapOutside(page)
    await expect(addRing(page)).toHaveCount(0)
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
    await expect(sceneMenuButton(page)).toHaveAttribute('aria-expanded', 'false')
  })

  test('the Environment drawer', async ({ page }) => {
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
  // Reload reloads the page: wait for the new page, or the check below passes on the old one and A closes while B is still reloading
  // (B's new page then finds the scene free and never shows Reload; WebKit reloads slowly enough for this to happen).
  await Promise.all([b.waitForEvent('load'), press(b, 'Reload')])
  await expect(b.getByText('This scene is open in another tab. This tab is read-only.')).toBeVisible() // still held
  await a.close()
  await expect(button(b, 'Reload')).toBeVisible()
  await press(b, 'Reload')
  await expect(status(b, 'Saved')).toBeVisible()
  // Editable: the Add button's ring offers its adds enabled.
  await openAdd(b)
  await expect(addItem(b, 'Box')).toBeEnabled()
  await b.keyboard.press('Escape')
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

test('with the font request delayed by two seconds the canvas does not move when the font arrives', async ({ page }) => {
  let delayed = 0
  await page.route('**/*.woff2', async (route) => {
    delayed++
    await new Promise((r) => setTimeout(r, 2000))
    await route.continue()
  })
  await watchCanvasRect(page)
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.fonts.check('14px "Geist Variable"')), { timeout: 15_000 }).toBe(true)
  await displayFrames(page, 30)
  expect(delayed).toBeGreaterThan(0)
  const seen = await canvasRectsSeen(page)
  expect(seen).toHaveLength(1)
})

test('the top bar is one row on the tablets, with a scene loaded and an object selected', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'checked at the tablets landscape sizes')
  await page.goto('/?e2e')
  await expect(status(page, 'Saved')).toBeVisible()
  await press(page, 'Add')
  await press(page, 'Box')
  await expect.poll(() => selectedName(page)).toBe('Box 1')
  // One row of floating groups (a 44 px control in 4 px padding and a 1 px border) in 8 px margins: the scene pill, the stage switch and the
  // view controls side by side.
  const bar = (await page.locator('header').boundingBox())!
  const pill = (await page.getByRole('group', { name: 'Scene', exact: true }).boundingBox())!
  const stages = (await page.getByRole('radiogroup', { name: 'Stage', exact: true }).boundingBox())!
  expect(bar.height).toBeLessThanOrEqual(8 + 44 + 2 * 4 + 2 * 1 + 8)
  expect(Math.abs(stages.y - pill.y)).toBeLessThan(1)
})

type Box = { x: number; y: number; width: number; height: number }
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** The element's box, which must be fully clear of the banner, with its centre really on top (the page would deliver a tap to it). */
async function expectClearOfBanner(target: ReturnType<Page['locator']>, banner: Box, opts: { drawer?: boolean } = {}) {
  await atRest(target) // the drawer and the object list slide in
  const box = (await target.boundingBox())!
  // An open drawer is allowed to sit over the notice; what matters then is that nothing covers the drawer.
  if (!opts.drawer) expect(intersects(box, banner), 'overlaps the notice').toBe(false)
  const onTop = await target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return hit !== null && el.contains(hit)
  })
  expect(onTop, 'is covered').toBe(true)
}

test.describe('a notice never covers the drawer or the object list', () => {
  // The notice runs across the scene under the top bar; the object list and the drawer float over the scene there (over the notice too): what
  // matters is that nothing covers them.
  test('read-only tab', async ({ context }, info) => {
    test.skip(info.project.name === 'android-tablet', 'desktop and one tablet project')
    const a = await context.newPage()
    await a.goto('/')
    await expect(status(a, 'Saved')).toBeVisible()
    await press(a, 'Add')
    await press(a, 'Box')
    await expect(status(a, 'Saved')).toBeVisible()
    const b = await context.newPage()
    await watchCanvasRect(b)
    await b.goto('/')
    const note = b.getByText('This scene is open in another tab. This tab is read-only.')
    await expect(note).toBeVisible()
    const banner = (await note.locator('..').boundingBox())!
    const row = (await openObjects(b)).getByRole('treeitem', { name: 'Box 1', exact: true })
    await expect(row).toBeVisible()
    await expectClearOfBanner(row, banner, { drawer: true })
    await tapAt(b, { x: (await row.boundingBox())!.x + 20, y: (await row.boundingBox())!.y + 20 })
    await expectClearOfBanner(b.getByLabel('Name', { exact: true }), banner, { drawer: true })
    await displayFrames(b, 30)
    expect(await canvasRectsSeen(b)).toHaveLength(1)
  })

  test('no-storage notice, on a tab that is fully editable', async ({ page }, info) => {
    test.skip(info.project.name === 'android-tablet', 'desktop and one tablet project')
    await page.addInitScript(() => {
      const deny = () => new DOMException('The user denied permission to access the database.', 'SecurityError')
      StorageManager.prototype.getDirectory = () => Promise.reject(deny())
      IDBFactory.prototype.open = () => {
        throw deny()
      }
    })
    await watchCanvasRect(page)
    await page.goto('/')
    const note = page.getByText('This browser is not allowing storage. Your work will not be saved.')
    await expect(note).toBeVisible()
    await press(page, 'Add')
    await press(page, 'Box')
    const banner = (await note.locator('..').boundingBox())!
    await expectClearOfBanner(page.getByLabel('Name', { exact: true }), banner, { drawer: true })
    await fill(page, 'Position X', '1') // the first field is reachable and works
    await expectClearOfBanner((await openObjects(page)).getByRole('treeitem', { name: 'Box 1', exact: true }), banner, { drawer: true })
    await displayFrames(page, 30)
    expect(await canvasRectsSeen(page)).toHaveLength(1)
  })

  test('the drawer at a narrow width is not covered by the notice', async ({ context }, info) => {
    test.skip(info.project.name !== 'desktop', 'narrow layout, set up on the desktop project')
    const a = await context.newPage()
    await a.goto('/')
    await expect(status(a, 'Saved')).toBeVisible()
    await press(a, 'Add')
    await press(a, 'Box')
    await expect(status(a, 'Saved')).toBeVisible()
    const b = await context.newPage()
    await b.setViewportSize({ width: 800, height: 900 })
    await b.goto('/')
    const note = b.getByText('This scene is open in another tab. This tab is read-only.')
    await expect(note).toBeVisible()
    const banner = (await note.locator('..').boundingBox())!
    const list = await openObjects(b)
    await expectClearOfBanner(list.getByRole('button', { name: 'Close objects', exact: true }), banner, { drawer: true })
    await activate(b, list.getByRole('treeitem', { name: 'Box 1', exact: true }))
    const drawer = b.getByRole('complementary', { name: 'Settings', exact: true })
    await expect(drawer).toBeVisible()
    await expectClearOfBanner(drawer.getByRole('button', { name: 'Tuck settings away', exact: true }), banner, { drawer: true })
    await expectClearOfBanner(drawer.getByLabel('Name', { exact: true }), banner, { drawer: true })
  })
})

test.describe('a tap outside an open menu only closes it', () => {
  async function selectedBox(page: Page) {
    await page.goto('/?e2e')
    await expect(status(page, 'Saved')).toBeVisible()
    await press(page, 'Add')
    await press(page, 'Box')
    await expect.poll(() => selectedName(page)).toBe('Box 1')
  }

  test('on empty viewport: the ring closes and the object stays selected', async ({ page }) => {
    await selectedBox(page)
    await openAdd(page)
    await expect(addItem(page, 'Sphere')).toBeVisible()
    await tapOutside(page) // an empty corner: with no menu open this would deselect
    await expect(addRing(page)).toHaveCount(0)
    await expect.poll(() => selectedName(page)).toBe('Box 1')
    await displayFrames(page, 10) // the deselect is decided a task after the tap
    await expect.poll(() => selectedName(page)).toBe('Box 1')
  })

  test('on a top-bar button: the ring closes and the button is not pressed', async ({ page }) => {
    await selectedBox(page)
    const objects = button(page, 'Objects')
    await expect(objects).toHaveAttribute('aria-expanded', 'false')
    await openAdd(page)
    await expect(addItem(page, 'Sphere')).toBeVisible()
    const b = (await objects.boundingBox())!
    await tapAt(page, { x: b.x + b.width / 2, y: b.y + b.height / 2 })
    await expect(addRing(page)).toHaveCount(0)
    await displayFrames(page, 10)
    await expect(objects).toHaveAttribute('aria-expanded', 'false')
  })

  test('a drag starting on the viewport does not move the camera', async ({ page }) => {
    await selectedBox(page)
    const id = await nodeIdOf(page, 'Box 1')
    const before = await screenPointOf(page, id)
    await openAdd(page)
    await expect(addItem(page, 'Sphere')).toBeVisible()
    await dragEmptyArea(page, { dx: 120, dy: 40 })
    await displayFrames(page, 20)
    const after = await screenPointOf(page, id)
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5)
    await page.keyboard.press('Escape') // Escape closes whatever the drag left open
    await expect(addRing(page)).toHaveCount(0)
  })

  test('a tap on the Add button closes its open ring, and Escape closes the scene menu', async ({ page }) => {
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await openAdd(page)
    await expect(addItem(page, 'Sphere')).toBeVisible()
    // A tap where the Add button is (the ring's backdrop lies over it while the ring is open).
    const add = (await button(page, 'Add').boundingBox())!
    await tapAt(page, { x: add.x + add.width / 2, y: add.y + add.height / 2 })
    await expect(addRing(page)).toHaveCount(0)
    await press(page, 'Scene menu')
    await expect(button(page, 'New scene')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button(page, 'New scene')).toBeHidden()
  })
})

test('at 1040 px the canvas does not move when the font arrives two seconds late', async ({ page }) => {
  await page.route('**/*.woff2', async (route) => {
    await new Promise((r) => setTimeout(r, 2000))
    await route.continue()
  })
  await page.setViewportSize({ width: 1040, height: 800 })
  await watchCanvasRect(page)
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.fonts.check('14px "Geist Variable"')), { timeout: 15_000 }).toBe(true)
  await displayFrames(page, 30)
  expect(await canvasRectsSeen(page)).toHaveLength(1)
})

test('the ring, the environment drawer and the scene menu opened at 1040 px and at 800 px are fully visible and not clipped', async ({ page }) => {
  const inside = async (locator: ReturnType<Page['locator']>) => {
    await atRest(locator)
    const b = (await locator.boundingBox())!
    const size = page.viewportSize()!
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width).toBeLessThanOrEqual(size.width)
    expect(b.y + b.height).toBeLessThanOrEqual(size.height)
    // Nothing clips or covers it: the page delivers a tap at its centre to it.
    expect(await locator.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return hit !== null && el.contains(hit) })).toBe(true)
  }
  for (const width of [1040, 800]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await openAdd(page)
    await inside(addItem(page, 'Sphere'))
    await inside(addItem(page, 'Chrome ball'))
    await page.keyboard.press('Escape')
    await expect(addRing(page)).toHaveCount(0)
    await expect(button(page, 'Add')).toBeFocused()
    await press(page, 'Environment')
    const panel = page.getByRole('region', { name: 'Environment panel' })
    await expect(panel).toBeVisible()
    await inside(page.getByRole('complementary', { name: 'Settings', exact: true }))
    await inside(panel.getByRole('radio').first())
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await inStage(page, 'set')
    await press(page, 'Scene menu')
    await expect(button(page, 'New scene')).toBeVisible()
    await inside(button(page, 'New scene'))
    await page.keyboard.press('Escape')
  }
})
