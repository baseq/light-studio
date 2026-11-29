import { type Page } from '@playwright/test'
import { BENCHMARK, QUALITY_TIERS, cameraBudgets, pixelRatioFor } from '../src/core/view/quality.js'
import { test, expect, activate, chooseLayout, tapAt, currentStage, frameCount, framesRenderedDuring, inStage, openSceneDocument, pickOnAddRing, settled, type Stage, viewRects } from './helpers.js'
import { dofScene } from './dofScenes.js'

// Quality tiers (Task 8): the Quality control, what a change of tier does to the canvas and the views, and the start-up timing test.

type Tier = 'high' | 'medium' | 'low'
type QualityState = { tier: Tier; choice: string; deviceClass: 'touch' | 'pointer'; test: { tier: Tier; medianMs: number | null; version: number; date: string; reason: string } | null; testing: boolean; pixelRatio: number; devicePixelRatio: number }
type Hook = {
  quality(): QualityState
  runQualityTest(): Promise<{ result: QualityState['test']; run: { samplesMs: number[]; discarded: number; warmUpMs: number } | null }>
  qualityTestRun(): { samplesMs: number[]; gathers: number; discarded: number; warmUpMs: number } | null
  setPixelRatio(ratio: number): void
  canvasBuffer(): { width: number; height: number; cssWidth: number; cssHeight: number; pixelRatio: number }
  viewStats(): { cameraImageWidth: number; cameraImageHeight: number; dofRan: boolean; frames: number }
  cameraViewMemory(): { imageSamples: number; imageWidth: number; dofWorkingWidth: number; estimatedImageBytes: number; estimatedDofBytes: number }
  rendererMemory(): { geometries: number; textures: number }
  programs(): number
  loseContext(): boolean
  restoreContext(): void
  contextLost(): boolean
}
/** Calls a method of the browser hook (once the canvas has installed it). */
async function hook<K extends keyof Hook>(page: Page, method: K, ...args: Parameters<Hook[K]>): Promise<Awaited<ReturnType<Hook[K]>>> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  return page.evaluate(
    ([m, a]) => {
      const h = (window as unknown as { __lightStudioE2E: Record<string, (...x: unknown[]) => unknown> }).__lightStudioE2E
      return h[m]!(...a)
    },
    [method, args] as [string, unknown[]],
  ) as Promise<Awaited<ReturnType<Hook[K]>>>
}

const LABEL: Record<Tier, string> = { high: 'High', medium: 'Medium', low: 'Low' }

/** The quality settings (the Camera ring's "Quality" opens them in a sheet). */
const settingsSheet = (page: Page) => page.getByRole('dialog', { name: 'Quality settings', exact: true })

/**
 * Opens the quality settings from the Camera stage's ring (the classic toolbar's Quality control opened them), and returns the stage the
 * screen was in, which `closeQuality` goes back to.
 */
async function openQuality(page: Page): Promise<Stage> {
  const from = await currentStage(page)
  await inStage(page, 'camera')
  await pickOnAddRing(page, 'Quality')
  await expect(settingsSheet(page)).toBeVisible()
  return from
}

/** Closes the quality settings, when open (Escape), and goes back to the stage `from`. */
async function closeQuality(page: Page, from: Stage) {
  if (await settingsSheet(page).isVisible()) await page.keyboard.press('Escape')
  await expect(settingsSheet(page)).toHaveCount(0)
  await inStage(page, from)
}

/** Expects the quality settings to be headed with `text`, the tier in use (as the toolbar's control was named). */
async function expectInUse(page: Page, text: string) {
  const from = await openQuality(page)
  await expect(settingsSheet(page).getByRole('heading')).toHaveText(text)
  await closeQuality(page, from)
}

async function choose(page: Page, tier: Tier | 'auto') {
  const from = await openQuality(page)
  const name = tier === 'auto' ? /^Automatic/ : LABEL[tier]
  await activate(page, settingsSheet(page).getByRole('radio', { name, exact: tier !== 'auto' }))
  await expect(settingsSheet(page)).toHaveCount(0)
  await inStage(page, from)
}

/** A sunlit, strongly blurred scene: a box in focus, a sphere far behind it. */
function blurredSunlit() {
  const s = dofScene({ x: 0, y: 1.6, z: 4.5 }, { x: 0, y: 0.4, z: 0 }, { focalLength: 50, fNumber: 1.4, focusDistance: 4.6 })
  s.prop('box', { x: -0.6, y: 0.4, z: 0 }, { x: 0.8, y: 0.8, z: 0.8 }, '#ffffff')
  s.prop('sphere', { x: 0.8, y: 0.4, z: -4 }, { x: 0.8, y: 0.8, z: 0.8 }, '#808080')
  return s
}

/** The canvas's drawing buffer is its CSS size at the tier's pixel ratio, and the camera image is the gate in device pixels. */
async function expectSharpAt(page: Page, tier: Tier) {
  const q = await hook(page, 'quality')
  const ratio = pixelRatioFor(tier, q.devicePixelRatio)
  expect(q.pixelRatio).toBe(ratio)
  const b = await hook(page, 'canvasBuffer')
  expect(b.pixelRatio).toBe(ratio)
  expect(Math.abs(b.width - b.cssWidth * ratio)).toBeLessThanOrEqual(1)
  expect(Math.abs(b.height - b.cssHeight * ratio)).toBeLessThanOrEqual(1)
  const r = await viewRects(page)
  expect(r.pixelRatio).toBe(ratio)
  if (!r.gate) return
  const st = await hook(page, 'viewStats')
  expect(Math.abs(st.cameraImageWidth - r.gate.width * ratio)).toBeLessThanOrEqual(1)
  expect(Math.abs(st.cameraImageHeight - r.gate.height * ratio)).toBeLessThanOrEqual(1)
}

test('the Quality settings show the tier; a choice applies at once, survives a reload, and Automatic goes back to the test\'s (here: the stored High)', async ({ page }) => {
  await page.goto('/?e2e')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/?e2e')
  await expectInUse(page, 'Quality: Auto (High)')
  const from = await openQuality(page)
  await expect(settingsSheet(page).getByRole('radio')).toHaveText(['Automatic (tested: High)', 'High', 'Medium', 'Low'])
  await expect(page.getByText('Tested: 0.10 ms per test pass → High')).toBeVisible()
  for (const r of await settingsSheet(page).getByRole('radio').all()) {
    const box = (await r.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  await closeQuality(page, from)
  await choose(page, 'low')
  await expectInUse(page, 'Quality: Low')
  await expect.poll(async () => (await hook(page, 'quality')).pixelRatio).toBe(1)
  expect(await page.evaluate(() => localStorage.getItem('light-studio:quality'))).toBe('low')
  await page.reload()
  await expectInUse(page, 'Quality: Low')
  expect(await hook(page, 'quality')).toMatchObject({ tier: 'low', choice: 'low', pixelRatio: 1 })
  await choose(page, 'auto')
  await expectInUse(page, 'Quality: Auto (High)')
  await page.reload()
  await expectInUse(page, 'Quality: Auto (High)')
})

test('a change of tier: the canvas and both views sharp at the new pixel ratio at once, depth of field re-run at the new sample count, then idle', async ({ page }) => {
  test.setTimeout(120_000)
  await openSceneDocument(page, blurredSunlit().doc)
  await chooseLayout(page, 'Split view', 30_000)
  await settled(page, 30_000)
  await expectSharpAt(page, 'high')
  for (const tier of ['medium', 'low', 'high'] as const) {
    await choose(page, tier)
    // The first frame at the new tier: the buffer already has its new size (no stretched frame from the old one).
    await expect.poll(async () => (await hook(page, 'quality')).tier).toBe(tier)
    await expect.poll(async () => (await hook(page, 'canvasBuffer')).pixelRatio).toBe(pixelRatioFor(tier, (await hook(page, 'quality')).devicePixelRatio))
    await settled(page, 30_000)
    await expectSharpAt(page, tier)
    const st = await hook(page, 'viewStats')
    expect(st.dofRan).toBe(true)
    const memory = await hook(page, 'cameraViewMemory')
    expect(memory.estimatedImageBytes).toBeLessThanOrEqual(QUALITY_TIERS[tier].imageBudgetBytes)
    expect(memory.estimatedDofBytes).toBeLessThanOrEqual(QUALITY_TIERS[tier].dofBudgetBytes)
    expect(await framesRenderedDuring(page)).toBe(0)
  }
})

test.describe('without a stored result (the real start-up path)', () => {
  test.use({ qualityStartUp: 'real' })

  test('the start-up timing test: runs once when the app is idle, draws no frame of the scene, frees what it made, is stored (when measured) with its median, date and version, and does not run again', async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto('/?e2e')
    // The tier stays the same whatever the test finds (a choice wins over Automatic), so nothing but the test happens.
    await page.evaluate(() => {
      localStorage.clear()
      localStorage.setItem('light-studio:quality', 'high')
    })
    await page.goto('/?e2e')
    await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
    // Not before the viewport is idle.
    expect(await hook(page, 'qualityTestRun')).toBeNull()
    const memory = await hook(page, 'rendererMemory')
    const programs = await hook(page, 'programs')
    const frames = await frameCount(page)
    await expect.poll(async () => (await hook(page, 'quality')).test, { timeout: 30_000 }).not.toBeNull()
    const q = await hook(page, 'quality')
    const run = (await hook(page, 'qualityTestRun'))!
    test.info().annotations.push({ type: 'timing test', description: `${run.samplesMs.length} frames of 1 and ${run.gathers} gathers, per gather ${q.test!.medianMs?.toFixed(3)} ms (${q.test!.reason}), warm-up ${run.warmUpMs.toFixed(0)} ms, discarded ${run.discarded} → ${q.test!.tier}` })
    expect(run.samplesMs.length).toBeGreaterThanOrEqual(1)
    expect(q.test).toMatchObject({ version: BENCHMARK.version })
    expect(Number.isNaN(Date.parse(q.test!.date))).toBe(false)
    const stored = await page.evaluate(() => localStorage.getItem('light-studio:quality-test'))
    // Only a result the measurement decided is kept for later starts.
    if (q.test!.reason === 'measured') expect(JSON.parse(stored!)).toEqual(q.test)
    else expect(stored).toBeNull()
    expect(q).toMatchObject({ tier: 'high', choice: 'high', testing: false })
    // No frame of the scene was drawn for it, it left nothing behind, and the app is idle after it.
    expect(await frameCount(page)).toBe(frames)
    expect(await hook(page, 'rendererMemory')).toEqual(memory)
    expect(await hook(page, 'programs')).toBe(programs)
    expect(await framesRenderedDuring(page)).toBe(0)
    // The next start finds a measured result and does not test again (an uncertain one is measured again).
    await page.reload()
    await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
    await settled(page)
    if (q.test!.reason === 'measured') {
      await page.evaluate(() => new Promise((r) => setTimeout(r, 2500)))
      expect(await hook(page, 'qualityTestRun')).toBeNull()
    } else {
      await expect.poll(async () => (await hook(page, 'qualityTestRun')) !== null, { timeout: 30_000 }).toBe(true)
    }
    // The settings show the reading.
    await openQuality(page)
    await expect(page.getByText(/^Tested: -?\d+\.\d\d ms per test pass → (High|Medium|Low)/)).toBeVisible()
    await expect(settingsSheet(page).getByRole('radio', { name: /^Automatic \(tested: (High|Medium|Low)\)$/ })).toBeVisible()
  })

  test('the default path at first start: Automatic, Medium until the test has run, then the test\'s decision', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the real start-up path is run on the desktop project')
    test.setTimeout(120_000)
    await page.goto('/?e2e')
    await page.evaluate(() => localStorage.clear())
    await page.goto('/?e2e')
    await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
    // Before the test: Medium, at Medium's pixel ratio.
    const before = await hook(page, 'quality')
    expect(before).toMatchObject({ tier: 'medium', choice: 'auto', test: null })
    expect(before.pixelRatio).toBe(pixelRatioFor('medium', before.devicePixelRatio))
    await expectInUse(page, 'Quality: Auto (Medium)')
    await expect.poll(async () => (await hook(page, 'quality')).test, { timeout: 30_000 }).not.toBeNull()
    const after = await hook(page, 'quality')
    test.info().annotations.push({ type: 'decision', description: `per gather ${after.test!.medianMs?.toFixed(3)} ms (${after.test!.reason}) → ${after.test!.tier}` })
    expect(after.tier).toBe(after.test!.tier)
    await expectInUse(page, `Quality: Auto (${LABEL[after.tier]})`)
    await settled(page)
    await expectSharpAt(page, after.tier)
  })
})

test('a touch device keeps the camera view within 128 + 64 MiB at High; a desktop may use High\'s larger budgets', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  await openSceneDocument(page, blurredSunlit().doc)
  await chooseLayout(page, 'Camera view', 30_000)
  await settled(page, 30_000)
  const q = await hook(page, 'quality')
  expect(q.deviceClass).toBe(testInfo.project.name === 'desktop' ? 'pointer' : 'touch')
  // A large gate: the pixel ratio forced to 3 (a large tablet's screen on this window).
  await hook(page, 'setPixelRatio', 3)
  await expect.poll(async () => (await viewRects(page)).pixelRatio, { timeout: 30_000 }).toBe(3)
  await settled(page, 60_000)
  const m = await hook(page, 'cameraViewMemory')
  const budgets = cameraBudgets('high', q.deviceClass)
  test.info().annotations.push({ type: 'large gate', description: `${m.imageWidth} px, ${m.imageSamples} samples, image ${(m.estimatedImageBytes / 2 ** 20).toFixed(1)} MiB, depth of field ${(m.estimatedDofBytes / 2 ** 20).toFixed(1)} MiB` })
  expect(m.estimatedImageBytes).toBeLessThanOrEqual(budgets.imageBudgetBytes)
  expect(m.estimatedDofBytes).toBeLessThanOrEqual(budgets.dofBudgetBytes)
  if (q.deviceClass === 'touch') {
    expect(m.estimatedImageBytes).toBeLessThanOrEqual(128 * 2 ** 20)
    expect(m.estimatedDofBytes).toBeLessThanOrEqual(64 * 2 ** 20)
  }
})

test('Re-test from the settings: Automatic follows the result; a context lost during the test abandons it at Medium, stored nothing', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/?e2e')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/?e2e')
  await settled(page)
  const from = await openQuality(page)
  await activate(page, page.getByRole('button', { name: 'Re-test', exact: true }))
  await expect(settingsSheet(page).getByRole('radio', { name: /^Automatic \(tested: (High|Medium|Low)\)$/ })).toBeVisible({ timeout: 30_000 })
  const q = await hook(page, 'quality')
  expect(q.tier).toBe(q.test!.tier)
  await expect(settingsSheet(page).getByRole('heading')).toHaveText(`Quality: Auto (${LABEL[q.tier]})`)
  await closeQuality(page, from)
  await settled(page, 30_000)
  // Lost during the test: abandoned.
  const stored = await page.evaluate(() => localStorage.getItem('light-studio:quality-test'))
  const result = await page.evaluate(async () => {
    const h = (window as unknown as { __lightStudioE2E: { runQualityTest(): Promise<{ result: unknown }>; loseContext(): boolean } }).__lightStudioE2E
    const running = h.runQualityTest()
    h.loseContext()
    return (await running).result
  })
  expect(result).toMatchObject({ tier: 'medium', reason: 'interrupted', medianMs: null })
  expect(await page.evaluate(() => localStorage.getItem('light-studio:quality-test'))).toBe(stored)
  expect((await hook(page, 'quality')).tier).toBe('medium')
  await hook(page, 'restoreContext')
  await expect.poll(() => hook(page, 'contextLost')).toBe(false)
  await settled(page, 30_000)
  await expectSharpAt(page, 'medium')
})

test('the Quality settings are reachable from the Camera ring and fit the page, in both orientations', async ({ page }, testInfo) => {
  await page.goto('/?e2e')
  await page.evaluate(() => localStorage.clear())
  const v = page.viewportSize()!
  const sizes = testInfo.project.name === 'desktop' ? [v] : [v, { width: v.height, height: v.width }]
  for (const size of sizes) {
    await page.setViewportSize(size)
    await page.goto('/?e2e')
    await openQuality(page)
    const menu = page.getByRole('radiogroup', { name: 'Quality' })
    await expect(menu).toBeVisible()
    for (const el of [menu, page.getByRole('button', { name: 'Re-test', exact: true })]) {
      const box = (await el.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(size.width)
      expect(box.y + box.height).toBeLessThanOrEqual(size.height)
    }
    await page.screenshot({ path: testInfo.outputPath(`quality-menu-${size.width}x${size.height}.png`) })
    // A tap outside closes it and does nothing else (on the backdrop, beside the sheet).
    await tapAt(page, { x: 20, y: size.height - 20 })
    await expect(menu).toHaveCount(0)
  }
})
