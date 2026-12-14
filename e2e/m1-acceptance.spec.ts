import { type Page } from '@playwright/test'
import { releaseSelectedAim, clearStorage, test, expect, activate, closeEnvironment, dragGizmoHandle, fill, frameBrightness, importModel, isOn, luminanceAtWorld, nodeIdOf, nodeNames, nodeTarget, noteMissingFloatTargets, pixelColour, press, readStoredScene, screenPointOf, selectedName, selectNode, settled, expectModelSize } from './helpers.js'

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true })

/** True once the pixel at the cube's origin differs from an empty corner of the canvas. */
async function isDrawn(page: Page): Promise<boolean> {
  const b = (await page.locator('canvas').boundingBox())!
  // Below the top bar's floating controls, which lie over the canvas.
  const empty = await pixelColour(page, { x: b.x + 30, y: b.y + 100 })
  const at = await pixelColour(page, await screenPointOf(page, await nodeIdOf(page, 'cube')))
  return at.some((v, i) => Math.abs(v - empty[i]!) > 4)
}

test('M1 journey: model, lights, environment, exposure, clay, ball, reload', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await clearStorage(page)
  await page.goto('/?e2e')

  // 1. Import the cube.
  await importModel(page, 'e2e/fixtures/cube.glb')
  await expectModelSize(page, ['1', '1', '1'])

  await expect.poll(() => isDrawn(page), { timeout: 20_000 }).toBe(true)

  // 2. A Fresnel spot beside the cube, pointing straight ahead (-Z), so it misses the cube; aim it at the cube with the gizmo.
  await press(page, 'Add')
  await press(page, 'Fresnel spot')
  await expect.poll(() => selectedName(page)).toBe('Fresnel spot 1')
  await fill(page, 'Position X', '3')
  await fill(page, 'Position Y', '1')
  await fill(page, 'Position Z', '1.7')
  // A light from the Light ring arrives aimed at its subject (aim-lock design, rule 6): freed with Release aim and turned straight ahead with
  // its rotation fields, it misses the cube as the classic toolbar's light did.
  const spot = await nodeIdOf(page, 'Fresnel spot 1')
  await releaseSelectedAim(page)
  for (const axis of ['X', 'Y', 'Z']) await fill(page, `Rotation ${axis}`, '0')
  await expect.poll(() => nodeTarget(page, spot)).toBeNull()
  await fill(page, 'Cone angle value', '100') // wide, so every aim the drag can land on still reaches the cube
  const litSide = { x: 0.2, y: 0.5, z: 0.5 } // on the cube's +Z face
  // Without float render targets the luminance cannot be read: off desktop only those assertions are left out, and the rest of the journey runs.
  const before = await luminanceAtWorld(page, litSide)
  noteMissingFloatTargets(before === null) // fails on desktop, where float render targets are required
  await expect.poll(() => isOn(page, 'Lit')).toBe(true)
  await press(page, 'Rotate')
  await dragGizmoHandle(page, spot, 'Y', { dx: 40, dy: 0 })
  await expect.poll(async () => Math.abs(Number(await field(page, 'Rotation Y').inputValue()))).toBeGreaterThan(0)
  if (before !== null) await expect.poll(() => luminanceAtWorld(page, litSide), { timeout: 15_000 }).toBeGreaterThan(before * 1.5 + 1)
  const spotLumens = await field(page, 'Output (lumens) value').inputValue()
  const spotRotation = await field(page, 'Rotation Y').inputValue()

  // 3. A Large soft box: a monolight with a 90 x 120 cm soft box fitted (scene version 10).
  await press(page, 'Add')
  await press(page, 'Large soft box')
  await expect.poll(() => selectedName(page)).toBe('Large soft box 1')
  const boxLumens = await field(page, 'Output (lumens) value').inputValue()
  // With the box on, the lamp's own cone is hidden (kept for when the box is off): the box's width is what the panel shows instead.
  await expect(field(page, 'Cone angle value')).toHaveCount(0)
  const boxWidth = await field(page, 'Width (cm) value').inputValue()

  // 4. The Overcast sky at 2000 lux.
  await press(page, 'Environment')
  const panel = page.getByRole('region', { name: 'Environment panel' })
  await activate(page, panel.getByRole('radio', { name: 'Overcast sky', exact: true }))
  await expect(panel.getByRole('radio', { name: 'Overcast sky', exact: true })).toHaveAttribute('aria-checked', 'true')
  await fill(page, 'Illuminance value', '2000')
  await expect(field(page, 'Illuminance value')).toHaveValue('2000')

  // 5. Auto exposure.
  const evBefore = await field(page, 'Viewer exposure value').inputValue()
  await press(page, 'Auto')
  await expect.poll(() => field(page, 'Viewer exposure value').inputValue(), { timeout: 15_000 }).not.toBe(evBefore)
  const exposure = await field(page, 'Viewer exposure value').inputValue()
  await closeEnvironment(page)
  await expect(panel).toBeHidden()
  await settled(page)
  const brightness = await frameBrightness(page)
  expect(brightness).toBeGreaterThan(0.25)
  expect(brightness).toBeLessThan(0.6)

  // 6. Clay on, then off.
  await press(page, 'Clay')
  await expect.poll(() => isOn(page, 'Clay')).toBe(true)
  await settled(page)
  const clayBrightness = await frameBrightness(page)
  expect(clayBrightness).toBeGreaterThan(0.05) // still a picture, not a blank frame
  await press(page, 'Clay')
  await expect.poll(() => isOn(page, 'Clay')).toBe(false)

  // 7. A grey ball.
  await press(page, 'Add')
  await press(page, 'Grey ball')
  await expect.poll(() => selectedName(page)).toBe('Grey ball 1')

  // 8. The stored scene has all of it, then the app reopens it.
  const stored = async () => {
    try {
      return JSON.parse(await readStoredScene(page)) as StoredScene
    } catch {
      return null
    }
  }
  await expect
    .poll(async () => Object.values((await stored())?.nodes ?? {}).map((n) => n.name).sort(), { timeout: 15_000 })
    .toEqual(['Fresnel spot 1', 'Grey ball 1', 'Large soft box 1', 'cube'])
  await expect.poll(async () => Math.abs(((await stored())?.environment.exposureEv ?? NaN) - Number(exposure)) < 0.001, { timeout: 15_000 }).toBe(true) // the field shows 3 decimals
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()

  const scene = (await stored())!
  expect(scene.environment).toMatchObject({ source: { kind: 'builtin', name: 'overcast' }, illuminanceLux: 2000 })
  expect(scene.environment.exposureEv).toBeCloseTo(Number(exposure), 2)
  const byName = (name: string) => Object.values(scene.nodes).find((n) => n.name === name)
  expect(byName('cube')).toMatchObject({ kind: 'model' })
  const spotNode = byName('Fresnel spot 1')!
  const boxNode = byName('Large soft box 1')!
  expect(spotNode).toMatchObject({ kind: 'light', lightType: 'spot', coneDeg: 100, transform: { position: { x: 3, y: 1, z: 1.7 } } })
  expect(spotNode.intensity).toBeCloseTo(Number(spotLumens), 0)
  const q = spotNode.transform!.rotation
  expect(((2 * Math.atan2(q.y, q.w)) * 180) / Math.PI).toBeCloseTo(Number(spotRotation), 1) // the aim the gizmo drag left, as a quaternion
  expect(boxNode).toMatchObject({ kind: 'light', lightType: 'mono', coneDeg: 55 /* the reflector's (MONO_DEFAULTS), kept under the box */, modifier: { kind: 'softbox', widthCm: Number(boxWidth), heightCm: 120 } })
  expect(Number(boxWidth)).toBe(90)
  expect(boxNode.intensity).toBeCloseTo(Number(boxLumens), 0)
  expect(byName('Grey ball 1')).toMatchObject({ kind: 'prop', shape: 'sphere', surface: 'grey18' })

  await expect.poll(() => nodeNames(page)).toEqual(['Fresnel spot 1', 'Grey ball 1', 'Large soft box 1', 'cube'])
  await expect.poll(() => isOn(page, 'Lit')).toBe(true) // a scene with lights opens in Lit view
  await expect.poll(() => isOn(page, 'Clay')).toBe(false)
  await selectNode(page, 'Fresnel spot 1')
  await expect(field(page, 'Output (lumens) value')).toHaveValue(spotLumens)
  await expect(field(page, 'Cone angle value')).toHaveValue('100')
  await expect(field(page, 'Rotation Y')).toHaveValue(spotRotation)
  await selectNode(page, 'Large soft box 1')
  await expect(field(page, 'Output (lumens) value')).toHaveValue(boxLumens)
  await expect(field(page, 'Width (cm) value')).toHaveValue(boxWidth)
  await press(page, 'Environment')
  await expect(page.getByRole('radio', { name: 'Overcast sky', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(field(page, 'Illuminance value')).toHaveValue('2000')
  await expect(field(page, 'Viewer exposure value')).toHaveValue(exposure)
  await closeEnvironment(page)
  await expect(panel).toBeHidden()
  await expect.poll(() => isDrawn(page), { timeout: 20_000 }).toBe(true)
  await settled(page)
  const reopened = await frameBrightness(page)
  expect(reopened).toBeGreaterThan(0.25) // not blank, not blown out
  expect(reopened).toBeLessThan(0.6)

  expect(errors).toEqual([])
})

type StoredScene = {
  nodes: Record<string, { name: string; kind: string; lightType?: string; shape?: string; surface?: string; intensity?: number; coneDeg?: number; width?: number; height?: number; modifier?: { kind: string; widthCm: number; heightCm: number } | null; transform?: { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } } }>
  environment: { source: { kind: string; name?: string }; illuminanceLux: number; exposureEv: number }
}
