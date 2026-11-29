import { type Page } from '@playwright/test'
import { EXPOSURE_CONSTANT, evForAverageLuminance } from '../src/core/optics/exposure.js'
import { makeExr, makeHdr } from '../src/engine/assets/hdriTestData.js'
import { test, expect, activate, tapUntilOpened, deselect, dragEmptyArea, importModel, settled, environmentStats, pixelColour, fill, luminanceAtWorld, luminanceAt, nodeIdOf, press, readStoredScene, removeStoredAssets, screenPointAtWorld, screenPointOf, storedAssetIds, requireFloatTargets } from './helpers.js'

/** A new scene's exposure: M1's EV 8 raised by the version 4 shift, as `DEFAULT_ENVIRONMENT` computes it (src/core/schema/factory.ts). */
const NEW_SCENE_EV = 8 + Math.log2(1.2 / EXPOSURE_CONSTANT)

const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const OVERCAST = 'public/hdri/overcast.hdr'

type SceneEnv = {
  hasEnvironment: boolean
  environmentId: string | null
  environmentSize: { width: number; height: number } | null
  hasTextureBackground: boolean
  environmentIntensity: number
  backgroundIntensity: number
}

// What the page logged, attached to a failing test.
const logs = new WeakMap<Page, string[]>()
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach('page-console', { body: (logs.get(page) ?? []).join('\n') || '(nothing)' })
})

/** Waits until storage has opened and the scene has been entered: entering a scene sets the view (Layout, with no lights), which would undo an earlier press of Lit. */
async function entered(page: Page): Promise<void> {
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
}

/** An empty scene (storage cleared), opened for e2e. */
async function fresh(page: Page): Promise<void> {
  if (!logs.has(page)) {
    const lines: string[] = []
    logs.set(page, lines)
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && lines.push(`${m.type()}: ${m.text()}`))
    page.on('pageerror', (e) => lines.push(`pageerror: ${e.message}`))
  }
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await entered(page)
}

async function openPanel(page: Page): Promise<void> {
  if ((await page.getByRole('button', { name: 'Environment', exact: true }).getAttribute('aria-expanded')) !== 'true') await press(page, 'Environment')
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeVisible()
}

/** Opens the panel with a tap that follows a drag or an Auto under software WebGL (see `tapUntilOpened`). */
async function openPanelAfterLoad(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Environment', exact: true })
  if ((await button.getAttribute('aria-expanded')) !== 'true') await tapUntilOpened(page, button, page.getByRole('region', { name: 'Environment panel' }))
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeVisible()
}

async function closePanel(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
}

/** Chooses a source by its label in the panel, then closes the panel. */
async function chooseSource(page: Page, label: string): Promise<void> {
  await openPanel(page)
  await activate(page, radio(page, label))
  await expect(radio(page, label)).toHaveAttribute('aria-checked', 'true')
  await closePanel(page)
}

async function setLux(page: Page, lux: number): Promise<void> {
  await openPanel(page)
  await fill(page, 'Illuminance value', String(lux))
  await closePanel(page)
}

const sceneEnvironment = (page: Page): Promise<SceneEnv> =>
  page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): SceneEnv } }).__lightStudioE2E.sceneEnvironment())

/** Waits until the environment image has been decoded and is lighting the scene. */
async function environmentLit(page: Page): Promise<void> {
  await page.waitForFunction(() => '__lightStudioE2E' in window)
  await expect.poll(async () => (await sceneEnvironment(page)).hasEnvironment, { timeout: 20_000 }).toBe(true)
}

async function importHdri(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await openPanel(page)
  const input = page.getByLabel('Import HDRI', { exact: true })
  await expect(input).toBeEnabled() // storage has opened
  await input.setInputFiles(file)
}

type StoredEnvironment = { source?: { kind: string; name?: string }; exposureEv?: number }
/** The environment of the stored scene; empty while the scene has not been written yet. */
const storedEnvironment = async (page: Page): Promise<StoredEnvironment> => {
  try {
    return (JSON.parse(await readStoredScene(page)) as { environment: StoredEnvironment }).environment
  } catch {
    return {}
  }
}
const exposureEv = async (page: Page): Promise<number> => (await storedEnvironment(page)).exposureEv ?? NaN

/** Mean displayed brightness of the canvas, 0 to 1 (sRGB-encoded channel mean of a real screenshot). */
async function canvasBrightness(page: Page): Promise<number> {
  const base64 = (await page.locator('canvas').screenshot()).toString('base64')
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += d[i]! + d[i + 1]! + d[i + 2]!
    return sum / (d.length / 4 * 3 * 255)
  }, base64)
}

const GROUND = { x: 0, y: 0, z: 0 }
/** The 18% ground is a perfectly matte surface: under an unoccluded sky of E lux its luminance is 0.18 E / pi. */
const groundNits = (lux: number) => (0.18 * lux) / Math.PI

async function ground(page: Page): Promise<number> {
  const l = await luminanceAtWorld(page, GROUND)
  requireFloatTargets(l === null)
  return l as number
}

test('an environment lights the scene in proportion to its lux', async ({ page }) => {
  await fresh(page)
  await press(page, 'Lit')
  await chooseSource(page, 'Overcast sky')
  await environmentLit(page)
  await setLux(page, 1000)
  const low = await ground(page)
  await setLux(page, 10000)
  const high = await ground(page)
  expect(high / low).toBeGreaterThan(10 * 0.97)
  expect(high / low).toBeLessThan(10 * 1.03)
  expect(high / groundNits(10000)).toBeGreaterThan(0.9)
  expect(high / groundNits(10000)).toBeLessThan(1.1)
  // Every bundled sky is calibrated alike: the ground under each is within 10% of the same level.
  for (const label of ['Interior', 'Sunny sky']) {
    await chooseSource(page, label)
    const l = await ground(page)
    expect(Math.abs(l / groundNits(10000) - 1), label).toBeLessThan(0.1)
  }
})

test('the sky turns clockwise seen from above as the rotation grows', async ({ page }) => {
  await fresh(page)
  // A sky that is bright on the north side (-Z) and dark on the south side, as an equirectangular image has it: longitude 0..0.5 is z < 0.
  const half = makeHdr(64, 32, (x) => (x < 32 ? [4, 4, 4] : [0, 0, 0]))
  await press(page, 'Add')
  await press(page, 'Plane')
  await fill(page, 'Position Y', '1')
  await fill(page, 'Rotation Y', '90') // its front faces +X: east
  const plane = await nodeIdOf(page, 'Plane 1')
  await press(page, 'Lit')
  await importHdri(page, { name: 'north.hdr', mimeType: 'application/octet-stream', buffer: Buffer.from(half) })
  await environmentLit(page)
  await fill(page, 'Rotation value', '0')
  await closePanel(page)
  const north = await luminanceAt(page, plane)
  requireFloatTargets(north === null)
  await openPanel(page)
  await fill(page, 'Rotation value', '90') // the bright north moves to the east
  await closePanel(page)
  const east = (await luminanceAt(page, plane))!
  await openPanel(page)
  await fill(page, 'Rotation value', '270') // and to the west
  await closePanel(page)
  const west = (await luminanceAt(page, plane))!
  // East-facing: the bright half is fully in view at 90, half in view at 0 (it is the north half; the plane sees the east half), and out of view at 270.
  expect(east).toBeGreaterThan(1.5 * north!)
  expect(north!).toBeGreaterThan(1.5 * west)
})

/** A box on an overcast sky at EV 20.8, the darkest (everything displays black), then Auto; `showBackground` says whether the sky stays in the picture. */
async function autoOnOvercast(page: Page, showBackground: boolean): Promise<void> {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Lit')
  await chooseSource(page, 'Overcast sky')
  await environmentLit(page)
  if (showBackground) {
    await dragEmptyArea(page, { dx: 0, dy: -400 }) // down to the horizon: about half the picture is sky
    await settled(page) // the orbit's damping has finished
  }
  await openPanelAfterLoad(page) // the tap may follow a drag
  await fill(page, 'Viewer exposure value', '20.8')
  if (!showBackground) await activate(page, field(page, 'Show background'))
  await closePanel(page)
  // With the sky hidden the neutral grey background alone displays about 13%; with the sky shown everything is dark at EV 20.8.
  const limit = showBackground ? 0.05 : 0.15
  await expect.poll(() => canvasBrightness(page)).toBeLessThan(limit)
  await openPanel(page)
  await press(page, 'Auto')
  await expect.poll(() => exposureEv(page)).not.toBe(20.8)
  await expect(field(page, 'Viewer exposure value')).not.toHaveValue('20.8')
  await closePanel(page)
}

test('Auto exposure brings a lit scene to mid grey, with the sky hidden', async ({ page }) => {
  await autoOnOvercast(page, false)
  await expect.poll(() => canvasBrightness(page)).toBeGreaterThan(0.25)
  expect(await canvasBrightness(page)).toBeLessThan(0.6)
})

test('Auto exposure brings a lit scene to mid grey, with the sky shown: the sky counts as light', async ({ page }) => {
  await autoOnOvercast(page, true)
  await expect.poll(() => canvasBrightness(page)).toBeGreaterThan(0.25)
  expect(await canvasBrightness(page)).toBeLessThan(0.6)
  // The sky the user sees is not blown out: metering it as black would have raised the exposure until it clipped.
  const box = (await page.locator('canvas').boundingBox())!
  const sky = await pixelColour(page, { x: box.x + box.width / 2, y: box.y + 8 })
  expect(Math.max(...sky)).toBeLessThan(240)
})

test('Auto meters only what is covered: a lit ground filling the frame and filling half of it read the same, and match the ground', async ({ page }, testInfo) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Sun') // source none: the sun is the only light, and it lights the ground uniformly
  await expect(page.getByRole('button', { name: 'Lit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await deselect(page)
  /** Auto's EV for the view as it is, and the EV of the ground's own luminance at the orbit target. */
  const readings = async (): Promise<{ auto: number; ground: number }> => {
    await settled(page)
    await openPanelAfterLoad(page)
    await fill(page, 'Viewer exposure value', '20.8')
    await press(page, 'Auto')
    await expect(field(page, 'Viewer exposure value')).not.toHaveValue('20.8')
    const auto = Number(await field(page, 'Viewer exposure value').inputValue())
    await closePanel(page)
    const l = await luminanceAtWorld(page, GROUND)
    requireFloatTargets(l === null)
    return { auto, ground: evForAverageLuminance(l as number) }
  }
  // Both views are orbits that end on a clamp, so the camera stops at once: an orbit that ends freely keeps easing (damping) for many seconds
  // under software WebGL, and the view does not settle. The orbit turns 2 pi radians per canvas height dragged: 0.3 of the height (108 degrees)
  // is past the 67 degrees from the default view to straight down, where the ground fills the frame.
  const canvas = (await page.locator('canvas').boundingBox())!
  await dragEmptyArea(page, { dx: 0, dy: Math.round(canvas.height * 0.3) }, 'middle')
  const full = await readings()
  await dragEmptyArea(page, { dx: 0, dy: -400 }) // down to the horizon: the ground fills about half of it, the rest is empty
  const half = await readings()
  testInfo.annotations.push({ type: 'Auto EV', description: `ground filling the frame ${full.auto} (ground ${full.ground.toFixed(3)}), ground filling half ${half.auto} (ground ${half.ground.toFixed(3)})` })
  expect(Math.abs(full.auto - half.auto)).toBeLessThan(0.15)
  expect(Math.abs(full.auto - full.ground)).toBeLessThan(0.2)
  expect(Math.abs(half.auto - half.ground)).toBeLessThan(0.2)
})

/** The three camera positions one orbit pixel apart, with the sky shown and the camera at the horizon; a test measures two of them, and the three pairs together are the three-way comparison. */
const ORBIT_PAIRS: [number, number][] = [
  [0, 1],
  [1, 2],
  [0, 2],
]

/** Auto's exposure at the given camera positions (0, 1 or 2 orbit pixels from the first), in order. */
async function autoAtOrbits(page: Page, positions: number[]): Promise<number[]> {
  await dragEmptyArea(page, { dx: 0, dy: -400 })
  const evs: number[] = []
  for (let at = 0; at <= Math.max(...positions); at++) {
    if (at > 0) await dragEmptyArea(page, { dx: 1, dy: 0 })
    if (!positions.includes(at)) continue
    await settled(page)
    await openPanelAfterLoad(page)
    await fill(page, 'Viewer exposure value', '20.8')
    await press(page, 'Auto')
    await expect(field(page, 'Viewer exposure value')).not.toHaveValue('20.8')
    evs.push(Number(await field(page, 'Viewer exposure value').inputValue()))
    await closePanel(page)
  }
  return evs
}

for (const [a, b] of ORBIT_PAIRS) {
  test(`Auto does not jump when the camera moves a pixel with a small bright sun in view (positions ${a} and ${b})`, async ({ page }) => {
    await fresh(page)
    await press(page, 'Add')
    await press(page, 'Box')
    await press(page, 'Lit')
    // A 2048 x 1024 sky with a one-pixel sun (0.18 degrees, a few screen pixels) 8 degrees above the horizon, straight ahead of the default camera
    // (column 320 is its azimuth): smaller than a cell of a 64 x 64 meter, so point sampling would hit or miss it.
    const sky = makeHdr(2048, 1024, (x, y) => (x === 320 && y === 466 ? [3e5, 3e5, 3e5] : [0.5, 0.5, 0.5]))
    await importHdri(page, { name: 'sun.hdr', mimeType: 'application/octet-stream', buffer: Buffer.from(sky) })
    await closePanel(page)
    await environmentLit(page)
    const evs = await autoAtOrbits(page, [a, b])
    expect(Math.max(...evs) - Math.min(...evs)).toBeLessThan(0.5)
  })
}

test('Auto sees a small sun: its exposure is within half a stop of the full-resolution average of the same view', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Lit')
  const sky = makeHdr(2048, 1024, (x, y) => (x === 320 && y === 466 ? [3e5, 3e5, 3e5] : [0.5, 0.5, 0.5]))
  await importHdri(page, { name: 'sun.hdr', mimeType: 'application/octet-stream', buffer: Buffer.from(sky) })
  await closePanel(page)
  await environmentLit(page)
  await dragEmptyArea(page, { dx: 0, dy: -400 })
  await settled(page)
  await openPanelAfterLoad(page) // the tap follows a drag and a heavy image load
  await fill(page, 'Viewer exposure value', '20.8')
  await press(page, 'Auto')
  await expect(field(page, 'Viewer exposure value')).not.toHaveValue('20.8')
  const autoEv = Number(await field(page, 'Viewer exposure value').inputValue())
  await closePanel(page)
  await settled(page)
  // The reference: the same view rendered at the full drawing-buffer resolution by the float-target path that `luminanceAt` uses, averaged over
  // every pixel, then turned into an exposure by the same core function. (A 64 x 64 point-sampled meter misses the sun and reads 2.4 stops under.)
  const average = await page.evaluate(() => (window as unknown as { __lightStudioE2E: { frameAverage(): number | null } }).__lightStudioE2E.frameAverage())
  requireFloatTargets(average === null)
  const referenceEv = evForAverageLuminance(average as number)
  expect(Math.abs(autoEv - referenceEv)).toBeLessThan(0.5)
})

for (const [a, b] of ORBIT_PAIRS) {
  test(`Auto does not jump between small orbits under the bundled sunny sky, its sun 48 degrees up above the view (positions ${a} and ${b})`, async ({ page }) => {
    await fresh(page)
    await press(page, 'Add')
    await press(page, 'Box')
    await press(page, 'Lit')
    await chooseSource(page, 'Sunny sky')
    await environmentLit(page)
    const evs = await autoAtOrbits(page, [a, b])
    expect(Math.max(...evs) - Math.min(...evs)).toBeLessThan(0.5)
  })
}

/** The RGB colours of the page pixels in a square of side 2r + 1 around p, row by row, from a real screenshot. */
async function pixelsAround(page: Page, p: { x: number; y: number }, r: number): Promise<[number, number, number][]> {
  const base64 = (await page.screenshot({ clip: { x: Math.round(p.x) - r, y: Math.round(p.y) - r, width: 2 * r + 1, height: 2 * r + 1 } })).toString('base64')
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    const out: [number, number, number][] = []
    for (let i = 0; i < d.length; i += 4) out.push([d[i]!, d[i + 1]!, d[i + 2]!])
    return out
  }, base64)
}

test('the grid looks the same at any exposure in Lit view', async ({ page }) => {
  await fresh(page)
  await press(page, 'Lit') // source none and no lights: the ground is black at every exposure, so only the grid can change
  const setEv = async (ev: number) => {
    await openPanel(page)
    await fill(page, 'Viewer exposure value', String(ev))
    await closePanel(page)
    await settled(page)
  }
  // A point on the section line along x = 0, in front of the default camera.
  const at = await screenPointAtWorld(page, { x: 0, y: 0, z: 2 })
  await setEv(2.8)
  const low = await pixelsAround(page, at, 5)
  const brightness = (c: [number, number, number]) => c[0] + c[1] + c[2]
  const line = low.reduce((best, c, i) => (brightness(c) > brightness(low[best]!) ? i : best), 0) // the brightest pixel is on the line
  expect(brightness(low[line]!), 'a grid line is drawn there').toBeGreaterThan(60)
  await setEv(14.8)
  const high = await pixelsAround(page, at, 5)
  for (let c = 0; c < 3; c++) expect(Math.abs(high[line]![c]! - low[line]![c]!), `channel ${c}: EV 2.8 ${low[line]}, EV 14.8 ${high[line]}`).toBeLessThanOrEqual(2)
})

test('Auto says so when there is nothing to meter, and changes nothing', async ({ page }) => {
  await fresh(page)
  await press(page, 'Lit') // Auto is for Lit view
  await openPanel(page)
  await press(page, 'Auto')
  await expect(page.getByRole('button', { name: 'Nothing to meter', exact: true })).toBeVisible()
  await expect(field(page, 'Viewer exposure value')).toHaveValue('8.79') // a new scene's exposure
})

test('importing an HDRI stores it, uses it, and it survives a reload', async ({ page }) => {
  await fresh(page)
  await press(page, 'Lit')
  await importHdri(page, OVERCAST)
  await expect(radio(page, 'overcast.hdr')).toHaveAttribute('aria-checked', 'true')
  await environmentLit(page)
  await expect.poll(() => storedAssetIds(page)).toHaveLength(1)
  await expect.poll(async () => (await storedEnvironment(page)).source?.kind).toBe('asset')
  const stored = JSON.parse(await readStoredScene(page))
  // Nothing photometric is stored: the image is measured when it is loaded.
  expect(Object.values(stored.assets)).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{64}$/), kind: 'hdri', name: 'overcast.hdr', ext: 'hdr', bytes: expect.any(Number) }])
  await page.reload()
  await entered(page)
  await press(page, 'Lit')
  await environmentLit(page)
  await openPanel(page)
  await expect(radio(page, 'overcast.hdr')).toHaveAttribute('aria-checked', 'true')
})

test('an imported HDR and an imported EXR with a bright top half light the ground at the set lux', async ({ page }) => {
  await fresh(page)
  await press(page, 'Lit')
  const top = (_x: number, y: number): [number, number, number] => (y < 16 ? [5, 5, 5] : [0.02, 0.02, 0.02])
  const files = [
    { name: 'sky.hdr', mimeType: 'application/octet-stream', buffer: Buffer.from(makeHdr(64, 32, top)) },
    { name: 'sky.exr', mimeType: 'image/x-exr', buffer: Buffer.from(makeExr(64, 32, top)) },
  ]
  for (const file of files) {
    await importHdri(page, file)
    await expect(radio(page, file.name)).toHaveAttribute('aria-checked', 'true')
    await fill(page, 'Illuminance value', '5000')
    await closePanel(page)
    await environmentLit(page)
    const l = await ground(page)
    expect(Math.abs(l / groundNits(5000) - 1), file.name).toBeLessThan(0.1)
  }
})

test('an image with a sun far above the half-float maximum still lights the ground at the set lux', async ({ page }) => {
  await fresh(page)
  await press(page, 'Lit')
  // 2k: one dim sky and one pixel at 45 degrees from the zenith that is 1e6 nits (above 65504 in the file, and after normalising).
  const sun = makeHdr(2048, 1024, (x, y) => (x === 700 && y === 256 ? [1e6, 1e6, 1e6] : [0.001, 0.001, 0.001]))
  await importHdri(page, { name: 'sun.hdr', mimeType: 'application/octet-stream', buffer: Buffer.from(sun) })
  await expect(radio(page, 'sun.hdr')).toHaveAttribute('aria-checked', 'true')
  await fill(page, 'Illuminance value', '20000')
  await closePanel(page)
  await environmentLit(page)
  const l = await ground(page)
  expect(Math.abs(l / groundNits(20000) - 1)).toBeLessThan(0.1)
  // The panel says so beside the source.
  await openPanel(page)
  await expect(page.getByRole('status').filter({ hasText: 'The brightest part of this image was limited.' })).toHaveText(
    'The brightest part of this image was limited. Total light is correct; the sun is slightly less intense than in the file.',
  )
})

test('a 4k image is reduced to 2k at load and lights the ground as the same sky at 2k does, at the set lux', async ({ page }, testInfo) => {
  await fresh(page)
  await press(page, 'Lit')
  // One sky drawn at both sizes from the same function of direction (u across, v down from the zenith): brighter towards the zenith, with a
  // broad bright patch 30 degrees up.
  const skyAt = (u: number, v: number): [number, number, number] => {
    const up = Math.max(0, 1 - 2 * v)
    const patch = Math.hypot(u - 0.3, v - 1 / 3) < 0.03 ? 40 : 0
    const l = 0.2 + 2 * up + patch
    return [l, l * 0.95, l * 0.85]
  }
  const sky = (w: number, h: number) => makeHdr(w, h, (x, y) => skyAt((x + 0.5) / w, (y + 0.5) / h))
  const lux = 8000
  const measured: Record<string, number> = {}
  let previous: string | null = null
  for (const [name, w, h] of [['sky-2k.hdr', 2048, 1024], ['sky-4k.hdr', 4096, 2048]] as const) {
    await importHdri(page, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(sky(w, h)) })
    await expect(radio(page, name)).toHaveAttribute('aria-checked', 'true')
    await fill(page, 'Illuminance value', String(lux))
    await closePanel(page)
    // This image's own environment, not the one before it.
    await expect.poll(async () => (await sceneEnvironment(page)).environmentId ?? previous, { timeout: 30_000 }).not.toBe(previous)
    const env = await sceneEnvironment(page)
    previous = env.environmentId
    expect(env.environmentSize, name).toEqual({ width: 2048, height: 1024 }) // the 4k image is reduced at load
    measured[name] = await ground(page)
  }
  const fourK = measured['sky-4k.hdr']!
  const twoK = measured['sky-2k.hdr']!
  testInfo.annotations.push({ type: 'ground luminance', description: `4k ${fourK.toFixed(2)} nits, 2k ${twoK.toFixed(2)} nits, expected ${groundNits(lux).toFixed(2)}; 4k/2k ${(fourK / twoK).toFixed(4)}, 4k/expected ${(fourK / groundNits(lux)).toFixed(4)}` })
  expect(Math.abs(fourK / twoK - 1)).toBeLessThan(0.02)
  expect(Math.abs(fourK / groundNits(lux) - 1)).toBeLessThan(0.1)
})

test('a broken HDRI shows a message and changes nothing', async ({ page }) => {
  await fresh(page)
  await importHdri(page, { name: 'broken.hdr', mimeType: 'application/octet-stream', buffer: Buffer.from('this is not an image') })
  await expect(page.getByRole('alert')).toHaveText('That file could not be read as an HDRI image.')
  await expect(radio(page, 'None')).toHaveAttribute('aria-checked', 'true')
  expect(await storedAssetIds(page)).toEqual([])
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  expect((await storedEnvironment(page)).source ?? { kind: 'none' }).toEqual({ kind: 'none' })
})

test('an imported HDRI whose file is missing says so, lights nothing, and keeps the source', async ({ page }) => {
  await fresh(page)
  await importHdri(page, OVERCAST)
  await expect(radio(page, 'overcast.hdr')).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => storedAssetIds(page)).toHaveLength(1)
  await expect.poll(async () => (await storedEnvironment(page)).source?.kind).toBe('asset')
  await removeStoredAssets(page)
  await page.reload()
  await entered(page)
  await openPanel(page)
  await expect(page.getByRole('status').filter({ hasText: 'Missing file' })).toBeVisible()
  await expect(radio(page, 'overcast.hdr')).toHaveAttribute('aria-checked', 'true')
  expect((await sceneEnvironment(page)).hasEnvironment).toBe(false)
})

test('when the scene stops being saved nothing is called a missing file', async ({ page }) => {
  await fresh(page)
  await importModel(page, 'e2e/fixtures/cube.glb')
  await importHdri(page, OVERCAST)
  await expect(radio(page, 'overcast.hdr')).toHaveAttribute('aria-checked', 'true')
  await closePanel(page)
  await press(page, 'Lit')
  await environmentLit(page)
  const hierarchy = page.getByRole('button', { name: 'Hierarchy', exact: true })
  if (await hierarchy.count()) await activate(page, hierarchy) // a drawer on narrow screens
  await expect(page.getByRole('treeitem', { name: 'cube', exact: true })).toBeVisible()
  await expect(page.getByLabel('Missing file')).toHaveCount(0)
  // What is on screen before: the model's pixel and the ground under the imported sky.
  const nodeId = await nodeIdOf(page, 'cube')
  if (await hierarchy.count()) await activate(page, hierarchy) // close the drawer again
  await deselect(page) // so the gizmo does not cover the model
  const modelPoint = await screenPointOf(page, nodeId)
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) <= 6)
  const placeholder = [0x9a, 0xa4, 0xb2] // the neutral loading placeholder's colour
  await expect.poll(async () => close(await pixelColour(page, modelPoint), placeholder), { timeout: 20_000 }).toBe(false)
  const modelBefore = await pixelColour(page, modelPoint)
  const groundPoint = { x: 2, y: 0, z: 2 }
  const groundBefore = await luminanceAtWorld(page, groundPoint)
  requireFloatTargets(groundBefore === null)
  expect(Math.abs((groundBefore as number) / groundNits(10000) - 1)).toBeLessThan(0.1)
  // Deleting the scene fails: the session gives up its storage (assets become unavailable) and the scene stays open, read-only.
  await page.evaluate(() => {
    FileSystemDirectoryHandle.prototype.removeEntry = () => Promise.reject(new DOMException('refused', 'QuotaExceededError'))
  })
  await press(page, 'Scene menu')
  await press(page, 'Delete scene')
  await press(page, 'Delete')
  await expect(page.getByText(/is not being saved and can no longer be edited/)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByLabel('Missing file')).toHaveCount(0)
  // The scene did not empty: the model is still drawn in its own colour (not the placeholder's) and the sky still lights the ground.
  await expect.poll(async () => close(await pixelColour(page, modelPoint), modelBefore), { timeout: 20_000 }).toBe(true)
  expect(close(await pixelColour(page, modelPoint), placeholder)).toBe(false)
  expect(Math.abs((await luminanceAtWorld(page, groundPoint))! / (groundBefore as number) - 1)).toBeLessThan(0.02)
  await openPanel(page)
  await expect(page.getByRole('status').filter({ hasText: 'Missing file' })).toHaveCount(0)
  await expect(radio(page, 'overcast.hdr')).toHaveAttribute('aria-checked', 'true') // the source is kept
})

test('adding the first light is one undo step including its exposure', async ({ page }) => {
  await fresh(page)
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sun')
  await expect(page.getByRole('treeitem', { name: 'Sun 1', exact: true })).toBeVisible()
  const probe = await luminanceAtWorld(page, GROUND)
  requireFloatTargets(probe === null)
  await expect.poll(() => exposureEv(page)).not.toBe(NEW_SCENE_EV) // a new scene's exposure
  const metered = await exposureEv(page)
  // A sun at 45 degrees lighting an 18% ground: the exposure puts that on mid grey, near EV 12 to 13 (11 to 12 with the M1 constant 1.2).
  expect(metered).toBeGreaterThan(9.79)
  expect(metered).toBeLessThan(15.79)
  await press(page, 'Undo') // everything the add did, together
  await expect(page.getByRole('treeitem', { name: 'Sun 1', exact: true })).toHaveCount(0)
  await expect(page.getByRole('treeitem', { name: 'Box 1', exact: true })).toBeVisible()
  await expect.poll(() => exposureEv(page)).toBe(NEW_SCENE_EV)
  // A second light leaves the exposure alone.
  await press(page, 'Add')
  await press(page, 'Sun')
  await expect.poll(() => exposureEv(page)).not.toBe(NEW_SCENE_EV)
  const again = await exposureEv(page)
  await press(page, 'Add')
  await press(page, 'Sun')
  await expect(page.getByRole('treeitem', { name: 'Sun 2', exact: true })).toBeVisible()
  // Polled: the stored scene may be mid-write right after the add (read as {} -> NaN); a changed exposure still fails at the timeout.
  await expect.poll(() => exposureEv(page)).toBe(again)
})

test('the environment panel opens by tap, closes on Escape and on a tap outside, and its controls are at least 44 px', async ({ page }) => {
  await fresh(page)
  await openPanel(page)
  for (const box of await page.getByRole('region', { name: 'Environment panel' }).getByRole('button').all()) {
    const b = (await box.boundingBox())!
    expect(b.height).toBeGreaterThanOrEqual(43.5)
    expect(b.width).toBeGreaterThanOrEqual(43.5)
  }
  for (const r of await page.getByRole('radio').all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
  await openPanel(page)
  const canvas = (await page.locator('canvas').boundingBox())!
  const tap = { x: canvas.x + canvas.width - 20, y: canvas.y + canvas.height - 20 }
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await page.touchscreen.tap(tap.x, tap.y)
  else await page.mouse.click(tap.x, tap.y)
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
})

test('the environment works offline', async ({ page, context }) => {
  await page.goto('/?e2e')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  await fresh(page)
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  await entered(page)
  await press(page, 'Lit')
  await chooseSource(page, 'Sunny sky')
  await expect.poll(async () => (await storedEnvironment(page)).source, { timeout: 15_000 }).toEqual({ kind: 'builtin', name: 'sunny' })
  await context.setOffline(true)
  await page.reload()
  await entered(page)
  await press(page, 'Lit')
  await environmentLit(page) // the bundled file came from the service worker's cache
  await chooseSource(page, 'Overcast sky')
  await expect.poll(async () => (await sceneEnvironment(page)).hasEnvironment).toBe(true)
  expect(await environmentStats(page)).toEqual({ environments: 1, references: 1 })
})
