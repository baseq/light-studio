import { test, expect, activate, editorState, freshNewLayout, inStage, optionsMenu, sceneNodes } from './helpers.js'

// Rings only add; the view settings are in the top bar's Options menu (docs/superpowers/specs/2026-12-10-rings-add-only-design.md, UX
// review m4).

test('the Light stage’s Options menu switches to Clay view, marks it, and closes', async ({ page }) => {
  await freshNewLayout(page)
  await inStage(page, 'light')
  const button = page.getByRole('button', { name: 'Options', exact: true })
  await activate(page, button)
  await activate(page, optionsMenu(page).getByRole('menuitemcheckbox', { name: 'Clay view', exact: true }))
  await expect(optionsMenu(page)).toHaveCount(0)
  await expect.poll(async () => (await editorState(page)).clay).toBe(true)
  await activate(page, button)
  await expect(optionsMenu(page).getByRole('menuitemcheckbox', { name: 'Clay view', exact: true })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(optionsMenu(page)).toHaveCount(0)
  await expect(button).toBeFocused()
})

test('the Camera stage’s Add button adds a camera at once, with no ring', async ({ page }) => {
  await freshNewLayout(page)
  await inStage(page, 'camera')
  const cameras = async () => (await sceneNodes(page)).filter((n) => n.kind === 'camera').length
  const before = await cameras()
  await activate(page, page.getByRole('button', { name: 'Add', exact: true }))
  await expect.poll(cameras).toBe(before + 1)
  await expect(page.getByRole('menu', { name: 'Add', exact: true })).toHaveCount(0)
})
