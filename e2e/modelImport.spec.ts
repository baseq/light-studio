import { type Page } from '@playwright/test'
import { cameraEv100, shutterSeconds } from '../src/core/optics/exposure.js'
import { test, expect, cameraScreenPointAtWorld, chooseLayout, deselect, fill, importModel, nodeIdOf, nodeNames, pixelColour, press, savedToStorage, screenPointOf, settled, storedNodes } from './helpers.js'

// Imported models keep their textures however soon after the page loads they are imported (KTX2 textures need the renderer before they can
// be transcoded: src/engine/assets/loaders.ts), and the console stays clean.

/** Every console error and page error, from the first navigation on. */
function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

async function freshPage(page: Page) {
  await page.goto('/?e2e')
  // Booted first: clearing storage while the app is still writing its first scene fails (an entry in use) or leaves its writes behind.
  await expect(page.getByLabel('Import model', { exact: true })).toBeEnabled()
  await page.evaluate(async () => {
    localStorage.clear()
    const root = await navigator.storage.getDirectory()
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.goto('/?e2e')
}

const red = (c: number[]) => c[0]! > c[1]! + 40 && c[0]! > c[2]! + 40

test('a KTX2-textured model imported as soon as the page can import shows its texture, with a clean console', async ({ page }) => {
  const errors = watchErrors(page)
  await freshPage(page)
  // As soon as the import button is enabled: the canvas (and so the KTX2 transcoder's GPU check) may not exist yet.
  await importModel(page, 'e2e/fixtures/cube-ktx2.glb')
  await expect.poll(() => nodeNames(page)).toContain('cube-ktx2')
  const id = await nodeIdOf(page, 'cube-ktx2')
  await deselect(page)
  await settled(page)
  // Its red comes only from the KTX2 texture (the material is white).
  const c = await pixelColour(page, await screenPointOf(page, id))
  expect(red(c), `${c}`).toBe(true)
  expect(errors).toEqual([])
})

for (const [file, name] of [['cube-ktx2.glb', 'cube-ktx2'], ['cube-draco.glb', 'cube-draco']] as const) {
  test(`${file}: imported, shown in the editor view and the camera view, with a clean console`, async ({ page }) => {
    const errors = watchErrors(page)
    await freshPage(page)
    await importModel(page, `e2e/fixtures/${file}`)
    await expect.poll(() => nodeNames(page)).toContain(name)
    const id = await nodeIdOf(page, name)
    // A sun, and a camera exposed for it (f/16, ND for EV100 15).
    await press(page, 'Add')
    await press(page, 'Sun')
    await press(page, 'Add')
    await press(page, 'Camera')
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(/^Camera/)
    // A camera from the Camera ring arrives aimed 1.6 m above the nearest object (spec 7.6), over this 1 m cube: Set from view gives it the
    // editor's framing, which shows the model, as the toolbar's camera (turned to the point the editor orbits) did.
    await press(page, 'Set from view')
    await fill(page, 'Aperture', '16')
    await fill(page, 'ISO', '100')
    await fill(page, 'ND value', String(15 - cameraEv100(16, shutterSeconds(180, 24), 100, 0)))
    await deselect(page)
    await chooseLayout(page, 'Split view', 20_000)
    await settled(page)
    await savedToStorage(page)
    const position = (await storedNodes(page)).find((n) => n.name === name)!.transform.position
    const inEditor = await pixelColour(page, await screenPointOf(page, id))
    const inCamera = await pixelColour(page, (await cameraScreenPointAtWorld(page, position))!)
    if (file === 'cube-ktx2.glb') {
      expect(red(inEditor), `editor ${inEditor}`).toBe(true)
      expect(red(inCamera), `camera ${inCamera}`).toBe(true)
    } else {
      // The Draco cube is grey: drawn (not the background) in both views.
      for (const c of [inEditor, inCamera]) expect(Math.abs(c[0]! - c[1]!) + Math.abs(c[1]! - c[2]!), `${c}`).toBeLessThan(30)
      expect(Math.max(...inCamera)).toBeGreaterThan(20)
    }
    expect(errors).toEqual([])
  })
}
