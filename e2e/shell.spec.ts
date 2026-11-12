import { expect, test, type Page } from '@playwright/test'
import { sceneMenuButton, canvasRectsSeen, corruptStoredScene, displayFrames, dragEmptyArea, fill, lastOpenedSceneId, nodeIdOf, press, screenPointOf, storedSceneFiles, tapAt, watchCanvasRect } from './helpers.js'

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
    await expect(sceneMenuButton(page)).toHaveAttribute('aria-expanded', 'false')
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

test('the toolbar is one row on the tablets, with a scene loaded and an object selected', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'checked at the tablets landscape sizes')
  await page.goto('/')
  await expect(status(page, 'Saved')).toBeVisible()
  await press(page, 'Add')
  await press(page, 'Box')
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveAttribute('aria-selected', 'true')
  const toolbar = (await page.getByRole('toolbar', { name: 'Toolbar', exact: true }).boundingBox())!
  const add = (await button(page, 'Add').boundingBox())!
  expect(toolbar.height).toBeLessThanOrEqual(add.height + 8 + 1 + 1) // one row of 44 px buttons, 4 px padding above and below, and the border
})

type Box = { x: number; y: number; width: number; height: number }
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** The element's box, which must be fully clear of the banner, with its centre really on top (the page would deliver a tap to it). */
async function expectClearOfBanner(target: ReturnType<Page['locator']>, banner: Box, opts: { drawer?: boolean } = {}) {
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

test.describe('a notice never covers the panels', () => {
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
    const row = b.getByRole('treeitem', { name: 'Box 1', exact: true })
    await expect(row).toBeVisible()
    await expectClearOfBanner(row, banner)
    await tapAt(b, { x: (await row.boundingBox())!.x + 20, y: (await row.boundingBox())!.y + 20 })
    await expectClearOfBanner(b.getByLabel('Name', { exact: true }), banner)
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
    await expectClearOfBanner(page.getByRole('treeitem', { name: 'Box 1', exact: true }), banner)
    await expectClearOfBanner(page.getByLabel('Name', { exact: true }), banner)
    await fill(page, 'Position X', '1') // the first field is reachable and works
    await displayFrames(page, 30)
    expect(await canvasRectsSeen(page)).toHaveLength(1)
  })

  test('an open drawer in the narrow layout is not covered by the notice', async ({ context }, info) => {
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
    await press(b, 'Hierarchy')
    const banner = (await note.locator('..').boundingBox())!
    const drawer = b.getByRole('complementary', { name: 'Hierarchy panel' })
    await expect(drawer).toBeVisible()
    await expectClearOfBanner(drawer.getByRole('button', { name: 'Close panel', exact: true }), banner, { drawer: true })
    await expectClearOfBanner(drawer.getByRole('treeitem', { name: 'Box 1', exact: true }), banner, { drawer: true })
  })
})

test.describe('a tap outside an open menu only closes it', () => {
  async function selectedBox(page: Page) {
    await page.goto('/?e2e')
    await expect(status(page, 'Saved')).toBeVisible()
    await press(page, 'Add')
    await press(page, 'Box')
    const row = page.getByRole('treeitem', { name: 'Box 1', exact: true })
    await expect(row).toHaveAttribute('aria-selected', 'true')
    return row
  }

  test('on empty viewport: the menu closes and the object stays selected', async ({ page }) => {
    const row = await selectedBox(page)
    await press(page, 'Add')
    await expect(button(page, 'Sphere')).toBeVisible()
    await tapOutside(page) // an empty corner: with no menu open this would deselect
    await expect(button(page, 'Sphere')).toBeHidden()
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await displayFrames(page, 10) // the deselect is decided a task after the tap
    await expect(row).toHaveAttribute('aria-selected', 'true')
  })

  test('on a toolbar button: the menu closes and the button is not pressed', async ({ page }) => {
    await selectedBox(page)
    const snap = button(page, 'Snap')
    const before = await snap.getAttribute('aria-pressed')
    await press(page, 'Add')
    await expect(button(page, 'Sphere')).toBeVisible()
    const b = (await snap.boundingBox())!
    await tapAt(page, { x: b.x + b.width / 2, y: b.y + b.height / 2 })
    await expect(button(page, 'Sphere')).toBeHidden()
    await displayFrames(page, 10)
    await expect(snap).toHaveAttribute('aria-pressed', before!)
  })

  test('a drag starting on the viewport does not move the camera', async ({ page }) => {
    await selectedBox(page)
    const id = await nodeIdOf(page, 'Box 1')
    const before = await screenPointOf(page, id)
    await press(page, 'Add')
    await expect(button(page, 'Sphere')).toBeVisible()
    await dragEmptyArea(page, { dx: 120, dy: 40 })
    await displayFrames(page, 20)
    const after = await screenPointOf(page, id)
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5)
    await page.keyboard.press('Escape') // Escape closes whatever the drag left open
    await expect(button(page, 'Sphere')).toBeHidden()
  })

  test('the menu\'s own button still toggles it, and Escape closes it', async ({ page }) => {
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await press(page, 'Add')
    await expect(button(page, 'Sphere')).toBeVisible()
    await press(page, 'Add')
    await expect(button(page, 'Sphere')).toBeHidden()
    await press(page, 'Scene menu')
    await expect(button(page, 'New scene')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(button(page, 'New scene')).toBeHidden()
  })
})

test.describe('the toolbar is always one row', () => {
  const ROW = 53 // 44 px buttons with 4 px above and below, and the border

  for (const width of [1040, 800]) {
    test(`at ${width} px wide its height is one row, with a scene loaded and an object selected`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/')
      await expect(status(page, 'Saved')).toBeVisible()
      await press(page, 'Add')
      await press(page, 'Box')
      if (width >= 1024) await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toHaveAttribute('aria-selected', 'true')
      else {
        await press(page, 'Inspector') // a drawer in the narrow layout
        await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
      }
      const outer = (await page.getByRole('toolbar', { name: 'Toolbar', exact: true }).locator('..').boundingBox())!
      expect(outer.height).toBeLessThanOrEqual(ROW)
    })
  }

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

  test('at 800 px a button that starts off screen can be scrolled into view and tapped, and a fade shows which side has more', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 800 })
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    const toolbar = page.getByRole('toolbar', { name: 'Toolbar', exact: true })
    const clay = button(page, 'Clay')
    expect((await clay.boundingBox())!.x).toBeGreaterThan(800) // it starts off screen
    await expect(page.getByTestId('toolbar-fade-right')).toBeVisible()
    await expect(page.getByTestId('toolbar-fade-left')).toHaveCount(0)
    await toolbar.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
    const box = (await clay.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(800)
    await expect(page.getByTestId('toolbar-fade-left')).toBeVisible()
    await expect(page.getByTestId('toolbar-fade-right')).toHaveCount(0)
    await press(page, 'Clay')
    await expect(clay).toHaveAttribute('aria-pressed', 'true')
  })

  test('menus opened at 1040 px, and from a scrolled toolbar at 800 px, are fully visible and not clipped', async ({ page }) => {
    const inside = async (locator: ReturnType<Page['locator']>) => {
      const b = (await locator.boundingBox())!
      const size = page.viewportSize()!
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.y).toBeGreaterThanOrEqual(0)
      expect(b.x + b.width).toBeLessThanOrEqual(size.width)
      expect(b.y + b.height).toBeLessThanOrEqual(size.height)
      // Nothing clips or covers it: the page delivers a tap at its centre to it.
      expect(await locator.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return hit !== null && el.contains(hit) })).toBe(true)
    }
    await page.setViewportSize({ width: 1040, height: 800 })
    await page.goto('/')
    await expect(status(page, 'Saved')).toBeVisible()
    await press(page, 'Add')
    await expect(button(page, 'Sphere')).toBeVisible()
    await inside(button(page, 'Sphere'))
    await inside(button(page, 'Moon'))
    await page.keyboard.press('Escape')
    await expect(button(page, 'Add')).toBeFocused()

    await page.setViewportSize({ width: 800, height: 800 })
    const toolbar = page.getByRole('toolbar', { name: 'Toolbar', exact: true })
    await toolbar.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
    await press(page, 'Environment')
    const panel = page.getByRole('region', { name: 'Environment panel' })
    await expect(panel).toBeVisible()
    await inside(panel.locator('..'))
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await toolbar.evaluate((el) => el.scrollTo({ left: 0 }))
    await press(page, 'Scene menu')
    await expect(button(page, 'New scene')).toBeVisible()
    await inside(button(page, 'New scene'))
  })
})
