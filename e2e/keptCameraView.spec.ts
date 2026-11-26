import { type Page } from '@playwright/test'
import { test, expect, chooseLayout, fill, openSceneDocument, pagePixels, settled, viewRects } from './helpers.js'
import { dofScene } from './dofScenes.js'

// An editor-only frame (the editor view's orbit) presents the camera view's kept image instead of rendering its scene again.

type Stats = { frames: number; sceneRendersLastFrame: number; cameraRendersLastFrame: number; dofPassesLastFrame: number; dofRan: boolean }
type Hook = { viewStats(): Stats; cameraImageLuminance(r: unknown): { values: number[] } | null }
const hook = (page: Page) => page.evaluateHandle(() => (window as unknown as { __lightStudioE2E: Hook }).__lightStudioE2E)

/** Records, in the page, the camera-view statistics of every frame drawn from now on. */
async function recordFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __lightStudioE2E: Hook; __framesSeen: Stats[] }
    w.__framesSeen = []
    let last = w.__lightStudioE2E.viewStats().frames
    const f = () => {
      const s = w.__lightStudioE2E.viewStats()
      if (s.frames !== last) {
        last = s.frames
        w.__framesSeen.push({ ...s })
      }
      requestAnimationFrame(f)
    }
    requestAnimationFrame(f)
  })
}
const framesSeen = (page: Page) => page.evaluate(() => (window as unknown as { __framesSeen: Stats[] }).__framesSeen.splice(0))

/** Drags in the editor view, away from the box (an orbit), in steps. */
async function orbit(page: Page, editor: { x: number; y: number; width: number; height: number }, steps = 10) {
  const from = { x: editor.x + editor.width * 0.15, y: editor.y + editor.height * 0.8 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + i * 12, from.y - i * 2)
  await page.mouse.up()
}

test('an orbit in split presents the kept camera image: no camera scene render or depth-of-field pass, its pixels unchanged; a document change mid-orbit is drawn in the next frame', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'an orbit with the mouse')
  test.setTimeout(120_000)
  // A sunlit box 4 m in front of a 50 mm camera focused at 2 m (blurred: depth of field runs).
  const s = dofScene({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 0.5, z: -4 }, { focalLength: 50, fNumber: 1.4, focusDistance: 2 })
  s.prop('box', { x: 0, y: 0.5, z: -4 }, { x: 1, y: 1, z: 1 }, '#c08040')
  await openSceneDocument(page, s.doc)
  await chooseLayout(page, 'Split view', 20_000)
  await settled(page)
  const { editor, gate } = await viewRects(page)
  const h = await hook(page)
  expect((await h.evaluate((x) => x.viewStats())).dofRan).toBe(true)
  const shown = await pagePixels(page, gate!)
  const image = (await h.evaluate((x, g) => x.cameraImageLuminance(g), gate))!.values
  const editorBefore = await pagePixels(page, editor!)

  await recordFrames(page)
  await orbit(page, editor!)
  await settled(page)
  const seen = await framesSeen(page)
  expect(seen.length).toBeGreaterThan(5)
  for (const s of seen) {
    expect(s.cameraRendersLastFrame, `frame ${s.frames}`).toBe(0)
    expect(s.dofPassesLastFrame, `frame ${s.frames}`).toBe(0)
    expect(s.sceneRendersLastFrame, `frame ${s.frames}`).toBe(1)
  }
  // The editor view turned; the camera view shows exactly what it showed.
  expect((await pagePixels(page, editor!)).data).not.toEqual(editorBefore.data)
  expect((await pagePixels(page, gate!)).data).toEqual(shown.data)
  expect((await h.evaluate((x, g) => x.cameraImageLuminance(g), gate))!.values).toEqual(image)

  // Mid-orbit, the box moves (a document change): the next frame draws the camera view again, and it shows the move.
  await page.getByRole('treeitem', { name: 'box 1', exact: true }).click()
  await expect(page.getByLabel('Position X', { exact: true })).toBeVisible()
  await settled(page)
  const beforeMove = (await h.evaluate((x, g) => x.cameraImageLuminance(g), gate))!.values
  await recordFrames(page)
  // The box is moved while the orbit's drag is still held (released after, so the drag is never taken for a tap that deselects).
  const from = { x: editor!.x + editor!.width * 0.15, y: editor!.y + editor!.height * 0.8 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + i * 12, from.y)
  await fill(page, 'Position X', '0.6')
  await page.mouse.up()
  await settled(page)
  const afterMove = await framesSeen(page)
  expect(afterMove.some((s) => s.cameraRendersLastFrame === 1)).toBe(true)
  expect((await h.evaluate((x, g) => x.cameraImageLuminance(g), gate))!.values).not.toEqual(beforeMove)
})
