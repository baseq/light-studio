import { type Page } from '@playwright/test'
import { test, expect, activate, bounceOff, deselect, distinctPixelColours, dragFromNode, fill, gizmoHandleAt, holdDrag, importModel, luminanceAt, luminanceAtWorld, nodeIdOf, pixelColour, press, readStoredScene, screenPointAtWorld, screenPointOf, settled as settledFrames, framesRenderedDuring, shadowStats, storedNodes, type StoredNode, tapNode, uncheck, requireFloatTargets, runAtTier, tierTitle } from './helpers.js'


/** The tiers the light calibration and shadow checks run at (the brief asks for Low; Medium lies between). */
const LIGHT_TIERS = ['high', 'low'] as const
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })
const pressed = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

type Stage = { plane: string }

/** A white plane facing +Z with its centre at (0, 1, 0), then a light added from `preset` and moved to (0, 1, z). */
async function stage(page: Page, preset: string, z: number, colour: string | null = '#ffffff'): Promise<Stage> {
  // Start from an empty scene even when this page already built one (the autosaved scene would reopen).
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  // The direct light alone: the floor's bounce (M3 Task 5c) would add to what the plane receives.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await bounceOff(page)
  await press(page, 'Add')
  await press(page, 'Plane')
  await fill(page, 'Position Y', '1')
  if (colour) await field(page, 'Colour').fill(colour)
  const plane = await nodeIdOf(page, 'Plane 1')
  await press(page, 'Add')
  await press(page, preset)
  await fill(page, 'Position Y', '1')
  await fill(page, 'Position Z', String(z))
  return { plane }
}

/** The luminance at the centre of a plane, located with the render's own camera (the canvas can resize as panels fill in). */
async function measure(page: Page, plane: string): Promise<number> {
  const l = await luminanceAt(page, plane)
  requireFloatTargets(l === null)
  return l as number
}

function watchConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test('adding a light switches to Lit view and lights the scene', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Plane')
  await fill(page, 'Position Y', '1')
  await expect(pressed(page, 'Layout')).toHaveAttribute('aria-pressed', 'true')
  const plane = await nodeIdOf(page, 'Plane 1')
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  await expect(pressed(page, 'Lit')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('treeitem', { name: 'Practical bulb 1', exact: true })).toBeVisible()
  await fill(page, 'Position Y', '1')
  await fill(page, 'Position Z', '1')
  expect(await measure(page, plane)).toBeGreaterThan(0)
  await press(page, 'Undo') // the Position Z edit
  await press(page, 'Undo') // the Position Y edit
  await press(page, 'Undo') // the light
  await expect(page.getByRole('treeitem', { name: 'Practical bulb 1', exact: true })).toHaveCount(0)
})

test('illuminance follows the inverse-square law', async ({ page }) => {
  const { plane } = await stage(page, 'Fresnel spot', 2)
  const near = await measure(page, plane)
  expect(near).toBeGreaterThan(0)
  await fill(page, 'Position Z', '4')
  const far = await measure(page, plane)
  expect(far).toBeGreaterThan(0)
  expect(near / far).toBeGreaterThan(4 * 0.98)
  expect(near / far).toBeLessThan(4 * 1.02)
})

test('a narrower spot cone is brighter at its centre', async ({ page }) => {
  const { plane } = await stage(page, 'Fresnel spot', 2)
  await fill(page, 'Cone angle value', '60')
  const wide = await measure(page, plane)
  await fill(page, 'Cone angle value', '10')
  const narrow = await measure(page, plane)
  expect(narrow).toBeGreaterThan(wide * 2)
})

test('warm and cool lights tint a grey surface', async ({ page }) => {
  const { plane } = await stage(page, 'Fresnel spot', 2, null)
  await fill(page, 'Output (lumens) value', '300')
  // The first light metered the exposure for the preset's output; this test reads displayed colour at 300 lm, so it sets the exposure it was written for
  // (EV 8 with the exposure constant 1.2, which is EV 8.79 with 0.694; the field takes tenths).
  await press(page, 'Environment')
  await fill(page, 'Viewer exposure value', '8.8')
  await page.keyboard.press('Escape')
  await fill(page, 'Colour temperature value', '3200')
  await expect.poll(async () => { const [r, , b] = await pixelColour(page, await screenPointOf(page, plane)); return r - b }).toBeGreaterThan(10)
  await fill(page, 'Colour temperature value', '9000')
  await expect.poll(async () => { const [r, , b] = await pixelColour(page, await screenPointOf(page, plane)); return b - r }).toBeGreaterThan(5)
})

test('a soft box lights the side it faces and not the other', async ({ page }) => {
  const { plane } = await stage(page, 'Large soft box', 1)
  const facing = await measure(page, plane)
  expect(facing).toBeGreaterThan(0)
  await fill(page, 'Rotation Y', '180')
  const away = await measure(page, plane)
  expect(away).toBeLessThan(facing * 0.01)
})

const intact = (page: Page) => expect.poll(() => distinctPixelColours(page, page.locator('canvas'))).toBeGreaterThan(8)

test('extreme spot values never blank the frame', async ({ page }) => {
  const errors = watchConsoleErrors(page)
  await stage(page, 'Fresnel spot', 2)
  // The slider's minimum stands for "intensity 0": the controls do not go lower than 1 lm.
  for (const [label, value] of [['Output (lumens) value', '1'], ['Output (lumens) value', '200000'], ['Cone angle value', '2'], ['Cone angle value', '160'], ['Colour temperature value', '2000'], ['Colour temperature value', '10000']] as const) {
    await fill(page, label, value)
    await intact(page)
  }
  await uncheck(page, 'On')
  await intact(page)
  expect(errors).toEqual([])
})

test('extreme soft box values never blank the frame', async ({ page }) => {
  const errors = watchConsoleErrors(page)
  await stage(page, 'Small LED panel', 1)
  for (const [label, value] of [['Width value', '0.05'], ['Height value', '0.05'], ['Output (lumens) value', '1'], ['Output (lumens) value', '200000'], ['Colour temperature value', '2000'], ['Colour temperature value', '10000']] as const) {
    await fill(page, label, value)
    await intact(page)
  }
  expect(errors).toEqual([])
})

test('a light is selected by tapping its helper, and has no scale mode', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Scale')
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  const light = await nodeIdOf(page, 'Practical bulb 1')
  await expect(pressed(page, 'Scale')).toBeDisabled() // the new light is selected
  await tapNode(page, await nodeIdOf(page, 'Box 1'))
  await expect(field(page, 'Name')).toHaveValue('Box 1')
  await expect(pressed(page, 'Scale')).toBeEnabled()
  await tapNode(page, light)
  await expect(field(page, 'Name')).toHaveValue('Practical bulb 1')
  await expect(pressed(page, 'Scale')).toBeDisabled()
  await expect(field(page, 'Scale X')).toHaveCount(0)
  // Hiding the light leaves it in the hierarchy.
  await uncheck(page, 'Visible')
  await expect(page.getByRole('treeitem', { name: 'Practical bulb 1', exact: true })).toBeVisible()
})

test('light edits are one undo step each and survive a reload', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await fill(page, 'Output (lumens) value', '5000')
  await fill(page, 'Cone angle value', '25')
  await press(page, 'Undo')
  await expect(field(page, 'Cone angle value')).toHaveValue('30')
  await expect(field(page, 'Output (lumens) value')).toHaveValue('5000')
  await press(page, 'Redo')
  await press(page, '6500 K')
  await expect(field(page, 'Colour temperature value')).toHaveValue('6500')
  await press(page, 'Undo')
  await expect(field(page, 'Colour temperature value')).toHaveValue('3200')
  await press(page, 'Redo')
  await expect
    .poll(async () => {
      try {
        const nodes = Object.values(JSON.parse(await readStoredScene(page)).nodes as Record<string, Record<string, unknown>>)
        const l = nodes.find((n) => n.kind === 'light')
        return l && [l.intensity, l.coneDeg, l.colorKelvin]
      } catch {
        return null // the file is being written
      }
    })
    .toEqual([5000, 25, 6500])
  await page.reload()
  await expect(pressed(page, 'Lit')).toHaveAttribute('aria-pressed', 'true')
  await activate(page, page.getByRole('treeitem', { name: 'Fresnel spot 1' }))
  await expect(field(page, 'Output (lumens) value')).toHaveValue('5000')
  await expect(field(page, 'Cone angle value')).toHaveValue('25')
  await expect(field(page, 'Colour temperature value')).toHaveValue('6500')
})

// ---- Absolute and cross-type accuracy: the stated lux or lumens are what the surface receives, at any colour. ----

const LUX = 1000
const D = 2 // metres from light to surface

/** The luminance of the white plane under one light of the given type, set up to give LUX at the plane's centre. */
/** The on-axis candela the inspector shows under "Beam centre". */
async function beamCentre(page: Page): Promise<number> {
  return Number(((await field(page, 'Beam centre').textContent()) ?? '').replace(' cd', ''))
}

async function luminanceUnder(page: Page, kind: 'sun' | 'point' | 'spot' | 'softbox', colour = '#ffffff'): Promise<number> {
  const preset = { sun: 'Sun', point: 'Practical bulb', spot: 'Fresnel spot', softbox: 'Small LED panel' }[kind]
  const { plane } = await stage(page, preset, D, colour)
  if (kind === 'sun') {
    // Along -Z, at the plane: the angles move the sun onto the horizon to the south, at (0, 0, 3.35) (it keeps its distance from the origin), and it shines toward the origin.
    await fill(page, 'Elevation value', '0')
    await fill(page, 'Azimuth value', '180')
    await fill(page, 'Illuminance (lux) value', String(LUX))
  } else if (kind === 'point') {
    await fill(page, 'Output (lumens) value', String(LUX * 4 * Math.PI * D * D))
  } else if (kind === 'spot') {
    await fill(page, 'Cone angle value', '40')
    await fill(page, 'Edge softness value', '0.2')
    // Lumens that give LUX on axis (candela = LUX * D^2), from the candela the inspector shows for 1000 lm.
    await fill(page, 'Output (lumens) value', '1000')
    await fill(page, 'Output (lumens) value', String((1000 * LUX * D * D) / (await beamCentre(page))))
  } else {
    await fill(page, 'Width value', '0.1')
    await fill(page, 'Height value', '0.1')
    // A small Lambertian emitter: E = L A / d^2 with L = lm / (pi A), so lm = E pi d^2.
    await fill(page, 'Output (lumens) value', String(LUX * Math.PI * D * D))
  }
  return measure(page, plane)
}

for (const tier of LIGHT_TIERS) test(`the same illuminance from a sun, a point light and a spot gives the same luminance${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  const lum = {} as Record<string, number>
  for (const kind of ['sun', 'point', 'spot'] as const) lum[kind] = await luminanceUnder(page, kind)
  console.log('cross-type luminance', JSON.stringify(lum))
  const all = Object.values(lum)
  expect(Math.max(...all) / Math.min(...all)).toBeLessThan(1.03)
})

// Three applies a (1 - F0) energy-conservation factor to the diffuse of its punctual lights (sun, spot, point) and not to area lights.
// So on a dielectric surface (F0 0.04) a soft box reads about 4% (0.06 stop) brighter than a point, spot or sun of the same
// illuminance. Accepted (docs/known-limitations.md): `softboxNits` stays the physically right conversion. The bounds fail if the
// offset grows, disappears unexpectedly or reverses. On a black plane only the specular term is left, and there the two agree.
for (const tier of LIGHT_TIERS) test(`a soft box agrees with a point light within the renderer's diffuse model${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  const point = await luminanceUnder(page, 'point')
  const softbox = await luminanceUnder(page, 'softbox')
  console.log('soft box vs point (white)', softbox, point, softbox / point)
  expect(softbox / point).toBeGreaterThan(1.0)
  expect(softbox / point).toBeLessThan(1.06)
  const blackPoint = await luminanceUnder(page, 'point', '#000000')
  const blackSoftbox = await luminanceUnder(page, 'softbox', '#000000')
  console.log('soft box vs point (black)', blackSoftbox, blackPoint)
  expect(Math.abs(blackSoftbox / blackPoint - 1)).toBeLessThan(0.03)
})

for (const tier of LIGHT_TIERS) test(`colour temperature does not change the output${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  const { plane } = await stage(page, 'Practical bulb', D)
  await fill(page, 'Output (lumens) value', String(LUX * 4 * Math.PI * D * D))
  const lum: number[] = []
  for (const k of ['2700', '5600', '10000']) {
    await fill(page, 'Colour temperature value', k)
    lum.push(await measure(page, plane))
  }
  console.log('kelvin luminance', JSON.stringify(lum))
  expect(Math.max(...lum) / Math.min(...lum)).toBeLessThan(1.02)
})

for (const tier of LIGHT_TIERS) test(`a sun of 1000 lux gives 1000 / pi nits on a white surface${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  const l = await luminanceUnder(page, 'sun')
  console.log('sun luminance', l, 'ratio', l / (LUX / Math.PI))
  expect(Math.abs(l / (LUX / Math.PI) - 1)).toBeLessThan(0.1)
})

for (const tier of LIGHT_TIERS) test(`a softer spot edge raises the centre luminance by the ratio of the effective solid angles${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  const { plane } = await stage(page, 'Fresnel spot', D)
  await fill(page, 'Cone angle value', '40')
  await fill(page, 'Output (lumens) value', '5000')
  await fill(page, 'Edge softness value', '0')
  const hardCd = await beamCentre(page)
  const hard = await measure(page, plane)
  await fill(page, 'Edge softness value', '1')
  const softCd = await beamCentre(page)
  const soft = await measure(page, plane)
  const expected = softCd / hardCd
  console.log('penumbra luminance', hard, soft, 'ratio', soft / hard, 'expected', expected)
  expect(Math.abs(soft / hard / expected - 1)).toBeLessThan(0.03)
  // Penumbra 1 halves the effective solid angle (closed form), so the centre is twice as bright.
  expect(Math.abs(soft / hard / 2 - 1)).toBeLessThan(0.03)
})

// ---- Shadows ----

const SHADOW_LIMIT = 'Only four lights can cast shadows at once. Turn shadows off on another light first.'

/** A 1 m box standing on the floor at the origin, lit by a sun at elevation 45 shining toward +X, so its shadow falls on the floor at x 0.5 to 1.5. */
async function boxAndSun(page: Page) {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sun')
  await fill(page, 'Elevation value', '45')
  await fill(page, 'Azimuth value', '270')
  return { inShadow: { x: 1, y: 0, z: 0 }, inLight: { x: 1, y: 0, z: 3 } }
}

for (const tier of LIGHT_TIERS) test(`a box casts a shadow on the ground${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  const { inShadow, inLight } = await boxAndSun(page)
  if (tier === 'low') {
    // The sun's shadow at Very high (4096) is drawn with Low's cap, 1024; the inspector says so.
    await press(page, 'Very high')
    await expect(page.getByText('Drawn at 1024 px at Low quality')).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { shadowMaps(): { mapSize: number; allocated: number | null }[] } }).__lightStudioE2E.shadowMaps()))
      .toEqual([{ type: 'DirectionalLight', mapSize: 1024, allocated: 1024 }])
  }
  const read = async (p: { x: number; y: number; z: number }) => {
    const l = await luminanceAtWorld(page, p)
    requireFloatTargets(l === null)
    return l as number
  }
  const lit = await read(inLight)
  const shadowed = await read(inShadow)
  console.log('ground luminance, lit and shadowed', lit, shadowed, shadowed / lit)
  expect(lit).toBeGreaterThan(0)
  expect(shadowed).toBeLessThan(lit * 0.5)
  await expect(field(page, 'Cast shadows')).toBeChecked()
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).not.toBeChecked()
  const litOff = await read(inLight)
  const shadowedOff = await read(inShadow)
  expect(Math.abs(shadowedOff / litOff - 1)).toBeLessThan(0.05)
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).toBeChecked()
  expect(await read(inShadow)).toBeLessThan((await read(inLight)) * 0.5)
})

test('shadows are drawn on change, not every frame, and follow a light moving', async ({ page }) => {
  const { inShadow } = await boxAndSun(page)
  const read = async () => {
    const l = await luminanceAtWorld(page, inShadow)
    requireFloatTargets(l === null)
    return l as number
  }
  await read()
  const stats = await shadowStats(page)
  expect(stats.enabled).toBe(true)
  expect(stats.autoUpdate).toBe(false)
  // A still scene is not refitted, however many frames pass (the readings above wait for frames too).
  await settledFrames(page)
  expect((await shadowStats(page)).fits).toBe(stats.fits)
  // Turning the sun to the other side moves the shadow: where it was is lit again.
  const before = await read()
  await fill(page, 'Azimuth value', '90')
  expect(await read()).toBeGreaterThan(before * 2)
  expect((await shadowStats(page)).fits).toBeGreaterThan(stats.fits)
})

/** A 1 m box on the floor at the origin and a sun moved to (x, y, 0) through the inspector; the sun is selected. */
async function boxAndSunAt(page: Page, x: number, y: number): Promise<string> {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sun')
  await fill(page, 'Position X', String(x))
  await fill(page, 'Position Y', String(y))
  await fill(page, 'Position Z', '0')
  return nodeIdOf(page, 'Sun 1')
}

const groundReading = async (page: Page, p: { x: number; y: number; z: number }) => {
  const l = await luminanceAtWorld(page, p)
  requireFloatTargets(l === null)
  return l as number
}

for (const tier of LIGHT_TIERS) test(`a sun shines from where it is placed toward the centre of the grid${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  await boxAndSunAt(page, 5, 5)
  // Seen from the sun at (5, 5, 0), the box hides the floor on its -X side: its shadow falls on x from -0.5 to -1.5.
  const west = { x: -1.2, y: 0, z: 0 }
  const east = { x: 1.2, y: 0, z: 0 }
  await expect(field(page, 'Elevation value')).toHaveValue('45')
  await expect(field(page, 'Azimuth value')).toHaveValue('90')
  expect(await groundReading(page, west)).toBeLessThan((await groundReading(page, east)) * 0.5)
  // Moved to the other side, through the inspector: the two points swap.
  await fill(page, 'Position X', '-5')
  await expect(field(page, 'Azimuth value')).toHaveValue('270')
  expect(await groundReading(page, east)).toBeLessThan((await groundReading(page, west)) * 0.5)
})

test('dragging a sun with the gizmo moves its shadow while the pointer is still down; a sun has no rotate handles', async ({ page }) => {
  const sun = await boxAndSunAt(page, 2, 2)
  const west = { x: -1.2, y: 0, z: 0 } // in the box's shadow while the sun is at x > 1.4
  const shadowed = await groundReading(page, west)
  const lit = await groundReading(page, { x: 1.2, y: 0, z: 0 })
  expect(shadowed).toBeLessThan(lit * 0.5)
  // Rotate mode, chosen with the box selected, is not offered for the sun: its gizmo shows the move handles.
  await activate(page, page.getByRole('treeitem', { name: 'Box 1', exact: true }))
  await press(page, 'Rotate')
  await expect(pressed(page, 'Rotate')).toHaveAttribute('aria-pressed', 'true')
  await activate(page, page.getByRole('treeitem', { name: 'Sun 1', exact: true }))
  await expect(pressed(page, 'Rotate')).toBeDisabled()
  await expect(field(page, 'Rotation X')).toHaveCount(0)
  // Drag the X arrow from x = 2 to about x = -2: the sun then shines from the -X side, and the point is lit.
  const from = await gizmoHandleAt(page, sun, 'X')
  const [a, b] = [await screenPointAtWorld(page, { x: 2, y: 2, z: 0 }), await screenPointAtWorld(page, { x: -2, y: 2, z: 0 })]
  const drag = await holdDrag(page, from)
  try {
    await drag.moveTo({ x: from.x + (b.x - a.x), y: from.y + (b.y - a.y) })
    await expect.poll(() => groundReading(page, west), { timeout: 20_000 }).toBeGreaterThan(lit * 0.5)
  } finally {
    await drag.release()
  }
  await expect.poll(async () => Number(await field(page, 'Position X').inputValue())).toBeLessThan(0)
})

test('a fifth shadow-casting light is refused', async ({ page }) => {
  const errors = watchConsoleErrors(page)
  await page.goto('/?e2e')
  for (let i = 0; i < 5; i++) {
    await press(page, 'Add')
    await press(page, 'Fresnel spot')
    await fill(page, 'Position X', String(i))
    if (i < 4) await expect(page.getByText(SHADOW_LIMIT, { exact: true })).toHaveCount(0)
  }
  // The fifth spot is selected: it is over the limit, so its toggle is off and says why.
  await expect(field(page, 'Name')).toHaveValue('Fresnel spot 5')
  await expect(field(page, 'Cast shadows')).not.toBeChecked()
  await expect(page.getByText(SHADOW_LIMIT, { exact: true })).toBeVisible()
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).not.toBeChecked()
  // Turning one of the others off lets it cast.
  await activate(page, page.getByRole('treeitem', { name: 'Fresnel spot 1', exact: true }))
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).not.toBeChecked()
  await activate(page, page.getByRole('treeitem', { name: 'Fresnel spot 5', exact: true }))
  await expect(field(page, 'Cast shadows')).toBeChecked()
  await expect(page.getByText(SHADOW_LIMIT, { exact: true })).toHaveCount(0)
  await intact(page)
  expect(errors).toEqual([])
})

test('a soft box offers no shadow toggle and shows the note', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Large soft box')
  await expect(field(page, 'Width')).toBeVisible()
  await expect(field(page, 'Cast shadows')).toHaveCount(0)
  await expect(page.getByText('Soft boxes do not cast shadows in this version.', { exact: true })).toBeVisible()
})

test('three shadow-casting spots at the highest quality keep the app interactive', async ({ page }) => {
  const errors = watchConsoleErrors(page)
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  for (let i = 0; i < 3; i++) {
    await press(page, 'Add')
    await press(page, 'Fresnel spot')
    await fill(page, 'Position X', String(i - 1))
    await fill(page, 'Position Y', '3')
    await press(page, 'Very high')
  }
  await expect(pressed(page, 'Very high')).toHaveAttribute('aria-pressed', 'true')
  await intact(page)
  await settledFrames(page)
  const fits = (await shadowStats(page)).fits
  expect(await framesRenderedDuring(page, 30)).toBe(0)
  expect((await shadowStats(page)).fits).toBe(fits)
  // Still responds: an edit lands and shows.
  await fill(page, 'Name', 'Key')
  await expect(page.getByRole('treeitem', { name: 'Key', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('a soft box lights the ground, like a white prop at the same place', async ({ page }) => {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Large soft box')
  await fill(page, 'Position Y', '2')
  await fill(page, 'Rotation X', '-90') // faces down
  const spot = { x: 0, y: 0, z: 0 }
  const unlit = 0 // nothing else lights the scene
  const ground = await luminanceAtWorld(page, spot)
  requireFloatTargets(ground === null)
  expect(ground as number).toBeGreaterThan(unlit + 1)
  // A white plane just above the ground at the same place gets the same light on albedo 1.
  await press(page, 'Add')
  await press(page, 'Plane')
  await fill(page, 'Rotation X', '-90')
  await fill(page, 'Position Y', '0.01')
  await field(page, 'Colour').fill('#ffffff')
  const white = await luminanceAtWorld(page, { x: 0, y: 0.01, z: 0 })
  console.log('soft box: ground', ground, 'white plane', white, 'ratio', (ground as number) / (white as number))
  expect(Math.abs((ground as number) / (0.18 * (white as number)) - 1)).toBeLessThan(0.1)
})

for (const tier of LIGHT_TIERS) test(`a spot lights the whole shadow of a box standing to one side of it${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Position X', '2') // the box spans x 1.5 to 2.5, y 0 to 1
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await fill(page, 'Position X', '0')
  await fill(page, 'Position Y', '3')
  await fill(page, 'Position Z', '0')
  await fill(page, 'Rotation X', '-90') // straight down
  await fill(page, 'Cone angle value', '150')
  // The floor point the top of the box shadows: the ray from the spot through the box's top face reaches the floor at x 3.5.
  const behind = { x: 3.5, y: 0, z: 0 }
  const shadowed = await luminanceAtWorld(page, behind)
  requireFloatTargets(shadowed === null)
  await activate(page, field(page, 'Cast shadows'))
  await expect(field(page, 'Cast shadows')).not.toBeChecked()
  const lit = (await luminanceAtWorld(page, behind)) as number
  console.log('spot shadow far end: shadowed', shadowed, 'lit', lit)
  expect(lit).toBeGreaterThan(0)
  expect(shadowed as number).toBeLessThan(lit * 0.1)
})

for (const tier of LIGHT_TIERS) test(`a spot level with the tops of the objects shadows the floor far behind them${tierTitle(tier)}`, async ({ page }) => {
  await runAtTier(page, tier, LIGHT_TIERS)
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  // The owner's scene: a 1 m sphere on the light's axis and a 1 m box beside it, both taller than the light is high.
  await press(page, 'Add')
  await press(page, 'Sphere')
  await press(page, 'Add')
  await press(page, 'Box')
  await fill(page, 'Position X', '0.6')
  await fill(page, 'Position Z', '-1.3')
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await fill(page, 'Position X', '3')
  await fill(page, 'Position Y', '0.6')
  await fill(page, 'Position Z', '0')
  await fill(page, 'Rotation Y', '90') // aims along -X, at the sphere
  await fill(page, 'Cone angle value', '60')
  // 3 m behind the sphere on the light's axis: the ray from the light to it passes through the sphere, 0.3 m above the floor at x = 0.
  const behind = { x: -3, y: 0, z: 0 }
  // The same distance from the light, 15 degrees to the +Z side: inside the cone, clear of both shadows.
  const turn = (15 * Math.PI) / 180
  const reach = 6 // horizontally, as for the point behind; both are on the floor, so they are equally far from the light
  const aside = { x: 3 - reach * Math.cos(turn), y: 0, z: reach * Math.sin(turn) }
  const shadowed = await luminanceAtWorld(page, behind)
  requireFloatTargets(shadowed === null)
  const lit = (await luminanceAtWorld(page, aside)) as number
  console.log('spot shadow far behind tall objects: behind', shadowed, 'aside', lit)
  expect(lit).toBeGreaterThan(0)
  expect(shadowed as number).toBeLessThan(lit * 0.1)
})

// ---- Clay and reference spheres ----

/** An empty scene (storage cleared), opened for e2e. */
async function emptyScene(page: Page): Promise<void> {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled() // the scene has been entered (which sets the view)
}

type Rgb = [number, number, number]
const reading = async (page: Page, world: { x: number; y: number; z: number }): Promise<Rgb> => pixelColour(page, await screenPointAtWorld(page, world))

test('clay mode removes colour and comes back off', async ({ page }) => {
  await emptyScene(page)
  // The box's own colour, lit directly: the floor's neutral bounce (M3 Task 5c) would wash it out.
  await bounceOff(page)
  await press(page, 'Add')
  await press(page, 'Box')
  for (const axis of ['X', 'Y', 'Z']) await fill(page, `Scale ${axis}`, '3')
  await fill(page, 'Position Y', '1.5')
  await field(page, 'Colour').fill('#ff0000')
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  // Off the line from the camera to the face, so the light's own helper is not what the pixel shows.
  await fill(page, 'Position X', '-1')
  await fill(page, 'Position Y', '1.5')
  await fill(page, 'Position Z', '3')
  await press(page, '6500 K')
  await fill(page, 'Output (lumens) value', '100') // dim enough that the red box is not tone-mapped towards white
  // An explicit viewer exposure: the one adding the light metered for this dim scene is the floor of the viewer's range, which moved
  // (-5.2 to -6 in Task 7). -5.2 is what this test was written against.
  await expect.poll(async () => JSON.parse(await readStoredScene(page)).environment.exposureEv).not.toBeCloseTo(8 + Math.log2(1.2 / 0.694), 6)
  await press(page, 'Environment')
  await fill(page, 'Viewer exposure value', '-5.2')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Environment panel' })).toBeHidden()
  await expect.poll(async () => JSON.parse(await readStoredScene(page)).environment.exposureEv).toBe(-5.2)
  const face = { x: 1.2, y: 0.3, z: 1.5 } // on the box's +Z face, off the gizmo
  const clay = pressed(page, 'Clay')
  await expect(pressed(page, 'Lit')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => { const [r, g] = await reading(page, face); return r - g }, { timeout: 15_000 }).toBeGreaterThan(40)
  await activate(page, clay)
  await expect(clay).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(async () => { const [r, g, b] = await reading(page, face); return Math.max(Math.abs(r - g), Math.abs(g - b)) }, { timeout: 15_000 })
    .toBeLessThan(12)
  expect((await reading(page, face))[1]).toBeGreaterThan(20) // lit grey, not black
  await activate(page, clay)
  await expect(clay).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => { const [r, g] = await reading(page, face); return r - g }, { timeout: 15_000 }).toBeGreaterThan(40)
})

test('an imported model turns neutral in clay mode, comes back, and needs no pointer to do so', async ({ page }) => {
  await emptyScene(page)
  await importModel(page, 'e2e/fixtures/cube-red.glb')
  await expect(field(page, 'Size')).toHaveText('1.00 x 1.00 x 1.00 m')
  await press(page, 'Add')
  await press(page, 'Practical bulb')
  await fill(page, 'Position X', '-1')
  await fill(page, 'Position Y', '1.5')
  await fill(page, 'Position Z', '3')
  await press(page, '6500 K')
  await fill(page, 'Output (lumens) value', '100')
  const face = { x: 0.3, y: 0.7, z: 0.5 } // the cube rests on the floor, so this is on its +Z face
  const redness = async () => { const [r, g] = await reading(page, face); return r - g }
  await expect.poll(redness, { timeout: 20_000 }).toBeGreaterThan(40)
  await settledFrames(page)
  await activate(page, pressed(page, 'Clay')) // nothing touches the canvas from here on
  await expect
    .poll(async () => { const [r, g, b] = await reading(page, face); return Math.max(Math.abs(r - g), Math.abs(g - b)) }, { timeout: 15_000 })
    .toBeLessThan(12)
  await activate(page, pressed(page, 'Clay'))
  await expect.poll(redness, { timeout: 15_000 }).toBeGreaterThan(40)
})

/** Under the Sunny sky, a chrome ball added where the camera looks, and how its centre looks. */
async function chromeBallUnderSunny(page: Page) {
  await emptyScene(page)
  await press(page, 'Lit')
  await press(page, 'Environment')
  await activate(page, page.getByRole('radio', { name: 'Sunny sky', exact: true }))
  await expect(page.getByRole('radio', { name: 'Sunny sky', exact: true })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lightStudioE2E: { sceneEnvironment(): { hasEnvironment: boolean } } }).__lightStudioE2E.sceneEnvironment().hasEnvironment), { timeout: 20_000 }).toBe(true)
  await press(page, 'Add')
  await press(page, 'Chrome ball')
  await expect(field(page, 'Surface')).toHaveText('Chrome ball')
  return nodeIdOf(page, 'Chrome ball 1')
}

test('a new reference ball rests on the floor where the camera looks, and slightly imprecise clicks on it do not send it away', async ({ page }) => {
  await emptyScene(page)
  await press(page, 'Add')
  await press(page, 'Grey ball')
  const ball = await nodeIdOf(page, 'Grey ball 1')
  let stored: StoredNode | undefined
  await expect.poll(async () => (stored = (await storedNodes(page)).find((n) => n.name === 'Grey ball 1')) !== undefined, { timeout: 15_000 }).toBe(true)
  const at = stored!.transform.position
  expect(at.y).toBeCloseTo(0.125, 6)
  // The default camera looks at the origin.
  expect(Math.abs(at.x)).toBeLessThan(0.5)
  expect(Math.abs(at.z)).toBeLessThan(0.5)
  await threeImpreciseClicks(page, ball)
})

/** Deselects, then clicks the ball three times, each click moving 3 px diagonally between press and release; the ball stays within 40 px. */
async function threeImpreciseClicks(page: Page, ball: string): Promise<void> {
  await deselect(page) // as reported: nothing selected, so a click lands on the ball and not on its gizmo
  await settledFrames(page)
  const start = await screenPointOf(page, ball)
  // A floor point 2.8 m from the orbit pivot (the origin): it moves on screen when the camera turns.
  const reference = { x: 2, y: 0, z: -2 }
  // Three clicks that each move 3 px diagonally between press and release: past the tap slop, so each is a small orbit.
  for (let i = 0; i < 3; i++) {
    const before = await screenPointAtWorld(page, reference)
    await dragFromNode(page, ball, { dx: 3, dy: 3 })
    await settledFrames(page)
    // Each click was an orbit, not a tap: nothing got selected, and the camera turned.
    await expect(page.locator('[role="treeitem"][aria-selected="true"]')).toHaveCount(0)
    const after = await screenPointAtWorld(page, reference)
    expect(Math.hypot(after.x - before.x, after.y - before.y), `click ${i + 1} turned the camera`).toBeGreaterThanOrEqual(1)
  }
  const end = await screenPointOf(page, ball)
  console.log('reference ball on screen before and after three 3 px clicks', start, end)
  expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeLessThan(40)
}

test('a new reference ball is moved toward the camera out of a box standing where the camera looks, and stays put when clicked imprecisely', async ({ page }) => {
  await emptyScene(page)
  await press(page, 'Add')
  await press(page, 'Box') // 1 m, resting on the floor at the origin, where the default camera looks
  await field(page, 'Colour').fill('#ff0000')
  await press(page, 'Add')
  await press(page, 'Grey ball')
  const ball = await nodeIdOf(page, 'Grey ball 1')
  let stored: StoredNode | undefined
  await expect.poll(async () => (stored = (await storedNodes(page)).find((n) => n.name === 'Grey ball 1')) !== undefined, { timeout: 15_000 }).toBe(true)
  const at = stored!.transform.position
  expect(at.y).toBeCloseTo(0.125, 6)
  // Outside the box, on the side toward the camera at (4, 3, 6): its centre at least 0.725 m (half the box, the radius and 0.1 m) from the box's centre plane.
  expect(at.x).toBeGreaterThan(0)
  expect(at.z).toBeGreaterThanOrEqual(0.725)
  await deselect(page)
  await settledFrames(page)
  // The ball is seen, not the red box around it.
  const [r, g] = await pixelColour(page, await screenPointOf(page, ball))
  expect(r - g, `ball pixel ${r}, ${g}`).toBeLessThan(40)
  await threeImpreciseClicks(page, ball)
})

async function rotateEnvironment(page: Page, deg: number): Promise<void> {
  await press(page, 'Environment')
  await fill(page, 'Rotation value', String(deg))
  await page.keyboard.press('Escape')
}

test('a chrome ball mirrors the environment, in clay mode too', async ({ page }) => {
  const ball = await chromeBallUnderSunny(page)
  const read = async () => {
    const l = await luminanceAt(page, ball)
    requireFloatTargets(l === null)
    return l as number
  }
  const before = await read()
  await rotateEnvironment(page, 180)
  const turned = await read()
  console.log('chrome ball centre, environment at 0 and 180 degrees', before, turned, turned / before)
  expect(Math.abs(turned / before - 1)).toBeGreaterThan(0.1)
  // Clay does not touch a reference ball: the same reading, and it still follows the environment.
  await activate(page, pressed(page, 'Clay'))
  await expect(pressed(page, 'Clay')).toHaveAttribute('aria-pressed', 'true')
  const clayTurned = await read()
  expect(Math.abs(clayTurned / turned - 1)).toBeLessThan(0.01)
  await rotateEnvironment(page, 0)
  const clayBefore = await read()
  expect(Math.abs(clayBefore / before - 1)).toBeLessThan(0.01)
})

test('a grey ball reflects 18% of the light: 0.18 E / pi, and 0.18 of a white matte plane', async ({ page }) => {
  const { plane } = await stage(page, 'Sun', D, '#ffffff')
  await fill(page, 'Elevation value', '0')
  await fill(page, 'Azimuth value', '180') // moved onto the horizon to the south: it shines along -Z, at the plane
  await fill(page, 'Illuminance (lux) value', String(LUX))
  const white = await measure(page, plane) // before the ball is in the scene
  await press(page, 'Add')
  await press(page, 'Grey ball')
  await expect(field(page, 'Surface')).toHaveText('18% grey ball')
  await expect(field(page, 'Colour')).toHaveCount(0)
  await fill(page, 'Position X', '1.5')
  await fill(page, 'Position Y', '1')
  await fill(page, 'Position Z', '0')
  // The point of the ball that faces the sun (+Z), 12.5 cm from its centre.
  const facing = { x: 1.5, y: 1, z: 0.125 }
  const l = await luminanceAtWorld(page, facing)
  requireFloatTargets(l === null)
  const expected = (0.18 * LUX) / Math.PI
  console.log('grey ball', l, 'expected 0.18 E / pi', expected, 'ratio', (l as number) / expected, '| white plane', white, '0.18 x white', 0.18 * white, 'ratio', (l as number) / (0.18 * white))
  expect(Math.abs((l as number) / expected - 1)).toBeLessThan(0.1)
  expect(Math.abs((l as number) / (0.18 * white) - 1)).toBeLessThan(0.15)
})

// ---- Cut-outs (a glTF MASK material) in clay ----

const MASK_QUAD = 'e2e/fixtures/mask-quad.glb'

/** The 1 m mask quad (opaque red on x < 0, a hole on x > 0) standing on the floor, and a sun from +Z at 30 degrees elevation; nothing selected. */
async function maskQuadUnderSun(page: Page, castShadow: boolean): Promise<void> {
  await emptyScene(page)
  await importModel(page, MASK_QUAD)
  await expect(page.getByRole('treeitem', { name: 'mask-quad', exact: true })).toBeVisible()
  if (!castShadow) await uncheck(page, 'Cast shadow')
  await press(page, 'Add')
  await press(page, 'Sun')
  await fill(page, 'Elevation value', '30')
  await fill(page, 'Azimuth value', '180')
  await deselect(page)
}

test('in clay mode a cut-out stays cut out: the solid part is grey and the hole shows what is behind', async ({ page }) => {
  await maskQuadUnderSun(page, false) // no shadow, so hiding the model changes only the model's own pixels
  const solid = { x: -0.25, y: 0.7, z: 0 }
  const hole = { x: 0.25, y: 0.7, z: 0 }
  await expect.poll(async () => { const [r, g] = await reading(page, solid); return r - g }, { timeout: 20_000 }).toBeGreaterThan(40)
  await activate(page, pressed(page, 'Clay'))
  await expect(pressed(page, 'Clay')).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(async () => { const [r, g, b] = await reading(page, solid); return Math.max(Math.abs(r - g), Math.abs(g - b)) }, { timeout: 15_000 })
    .toBeLessThan(12)
  expect((await reading(page, solid))[1]).toBeGreaterThan(20) // lit grey, not the background
  const withModel = await reading(page, hole)
  const solidShown = await reading(page, solid)
  await activate(page, page.getByRole('treeitem', { name: 'mask-quad', exact: true }))
  await uncheck(page, 'Visible')
  await deselect(page)
  await expect(page.getByRole('treeitem', { name: 'mask-quad', exact: true })).toBeVisible()
  // The same pixel with the model hidden: that is the hole. (Once the hide has been drawn the two agree.)
  await expect.poll(async () => (await reading(page, solid)).some((v, i) => Math.abs(v - solidShown[i]!) > 3), { timeout: 15_000 }).toBe(true) // the solid half is gone, so the hide has been drawn
  const hidden = await reading(page, hole)
  expect(hidden.every((v, i) => Math.abs(v - withModel[i]!) <= 3), `hole ${withModel} vs hidden ${hidden}`).toBe(true)
})

for (const clay of [false, true]) {
  test(`a cut-out casts a holed shadow, with clay ${clay ? 'on' : 'off'}`, async ({ page }) => {
    await maskQuadUnderSun(page, true)
    if (clay) await activate(page, pressed(page, 'Clay'))
    const read = async (p: { x: number; y: number; z: number }) => {
      const l = await luminanceAtWorld(page, p)
      requireFloatTargets(l === null)
      return l as number
    }
    // The sun shines toward -Z at 30 degrees: a point of the quad at height h shades the ground at z = -h / tan 30, so h = 0.5 gives z = -0.87.
    const lit = await read({ x: 0.3, y: 0, z: 2 })
    const underHole = await read({ x: 0.3, y: 0, z: -0.87 })
    const underSolid = await read({ x: -0.3, y: 0, z: -0.87 })
    console.log(`cut-out shadow, clay ${clay}: unshadowed`, lit, 'under the hole', underHole, 'under the solid half', underSolid)
    expect(lit).toBeGreaterThan(0)
    expect(Math.abs(underHole / lit - 1)).toBeLessThan(0.05)
    expect(underSolid).toBeLessThan(lit * 0.5)
  })
}
