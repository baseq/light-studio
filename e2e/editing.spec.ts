import { pickColour, test, expect, activate, optionsMenu, deselect, displayFrames, dragEmptyArea, dragFromNode, expectNothingSelected, fill, inStage, isOn, nodeIdOf, nodeNames, pixelColour, press, ringItem, screenPointOf, selectNode, setSnap, tapAt, tapNode } from './helpers.js'

async function addBox(page: import('@playwright/test').Page) {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await expect.poll(() => nodeNames(page)).toContain('Box 1')
  return nodeIdOf(page, 'Box 1')
}

test('add, select in the viewport, edit, undo, redo', async ({ page }) => {
  const id = await addBox(page)
  await deselect(page)
  await expectNothingSelected(page)
  await tapNode(page, id)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await fill(page, 'Position X', '1.5')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1.5')
  await press(page, 'Undo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0')
  await press(page, 'Redo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('1.5')
})

test('a gizmo drag is one snapped, undoable edit', async ({ page }) => {
  const id = await addBox(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  await dragFromNode(page, id, { dx: 120, dy: 0 })
  await expect
    .poll(async () => {
      const x = Number(await page.getByLabel('Position X', { exact: true }).inputValue())
      const z = Number(await page.getByLabel('Position Z', { exact: true }).inputValue())
      return Math.abs(x) + Math.abs(z)
    })
    .toBeGreaterThan(0)
  const x = Number(await page.getByLabel('Position X', { exact: true }).inputValue())
  const z = Number(await page.getByLabel('Position Z', { exact: true }).inputValue())
  expect(Math.abs(x * 10 - Math.round(x * 10))).toBeLessThan(1e-6)
  expect(Math.abs(z * 10 - Math.round(z * 10))).toBeLessThan(1e-6)
  await press(page, 'Undo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0')
  await expect(page.getByLabel('Position Z', { exact: true })).toHaveValue('0')
})

// A drag released while the finger still moves is a flick. On touch, Chromium made a fling of a flick in the viewport (despite its
// touch-action: none), the fling began a frame after the lift, and a touch that went down while it ran only stopped it: the button got pointerdown
// and pointerup and no click, so Undo did nothing. This taps one display frame after the lift, inside that window (on one worker, 16 of 16
// lost before the viewport cancelled its touch moves). The gizmo tests above lost their Undo the same way, at random, depending on how long
// their checks took between the lift and the tap.
test('a tap straight after flicking a gizmo handle is not lost', async ({ page }) => {
  const id = await addBox(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await dragFromNode(page, id, { dx: 120, dy: 0 })
  await displayFrames(page, 1)
  await press(page, 'Undo')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0')
  await expect(page.getByLabel('Position Z', { exact: true })).toHaveValue('0')
})

test('tapping a gizmo handle neither deselects nor adds an undo step', async ({ page }) => {
  const id = await addBox(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  // The Y arrow rises straight up from the origin, above the box's top face.
  const o = await screenPointOf(page, id)
  await tapAt(page, { x: o.x, y: o.y - 100 })
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Box 1')
  await press(page, 'Undo') // undoes the add, not a phantom move
  await expect.poll(() => nodeNames(page)).not.toContain('Box 1')
})

test('orbiting does not select or move anything', async ({ page }) => {
  await addBox(page)
  await deselect(page)
  await dragEmptyArea(page, { dx: 150, dy: 40 })
  await expectNothingSelected(page)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled() // only the add
  await press(page, 'Undo')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled() // no move was recorded
})

test('every control is at least 44 px', async ({ page }) => {
  await addBox(page)
  for (const el of await page.getByRole('button').all()) {
    const b = await el.boundingBox()
    if (!b) continue
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44)
  }
})

test('gizmo drag moves the selected prop when another prop overlaps it', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Box')
  await press(page, 'Add')
  await press(page, 'Sphere')
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Sphere 1')
  const sphere = await nodeIdOf(page, 'Sphere 1')
  const pos = async () => [0, 1, 2].map(() => 0).length && (await Promise.all(['X', 'Y', 'Z'].map((a) => page.getByLabel(`Position ${a}`, { exact: true }).inputValue())))
  const before = await pos()
  // Snapping is off by default (fine transform): on explicitly.
  await setSnap(page, true)
  await dragFromNode(page, sphere, { dx: 120, dy: 0 })
  await expect.poll(pos).not.toEqual(before)
  const after = (await pos()) as string[]
  for (const v of after) expect(Math.abs(Number(v) * 10 - Math.round(Number(v) * 10))).toBeLessThan(1e-6)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Sphere 1')
  await press(page, 'Undo')
  await expect.poll(pos).toEqual(before)
  // The box never moved: select it through the hierarchy and read its position.
  await selectNode(page, 'Box 1')
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0')
  await expect(page.getByLabel('Position Z', { exact: true })).toHaveValue('0')
})

test('changing the colour repaints the object, on every pick', async ({ page }) => {
  await page.goto('/?e2e')
  await press(page, 'Add')
  await press(page, 'Cylinder')
  await expect.poll(() => nodeNames(page)).toContain('Cylinder 1')
  const id = await nodeIdOf(page, 'Cylinder 1')
  const colour = page.getByLabel('Colour', { exact: true })

  // First pick: blue. Second pick: red. The second one is the case that used to be lost.
  await pickColour(colour, '#0000ff')
  await expect(colour).toHaveValue('#0000ff')
  await pickColour(colour, '#ff0000')
  await expect(colour).toHaveValue('#ff0000')

  // Deselect so the gizmo does not cover the object, then read the pixel at its centre.
  const point = await screenPointOf(page, id)
  await deselect(page)
  await expect
    .poll(
      async () => {
        const [r, g, b] = await pixelColour(page, point)
        return r > g + 40 && r > b + 40
      },
      { timeout: 20_000 },
    )
    .toBe(true)

  // Each pick is one undo step: one Undo brings back blue.
  await press(page, 'Undo')
  await expect
    .poll(
      async () => {
        const [r, g, b] = await pixelColour(page, point)
        return b > r + 40 && b > g + 40
      },
      { timeout: 20_000 },
    )
    .toBe(true)
})

test('the view controls exist, toggle by tap or click and are at least 44 px', async ({ page }) => {
  await page.goto('/?e2e')
  // On the stage screen they are the Light stage's Options.
  await inStage(page, 'light')
  await activate(page, page.getByRole('button', { name: 'Options', exact: true }))
  for (const name of ['Layout view', 'Lit view', 'Clay view']) {
    const b = await ringItem(optionsMenu(page), name).boundingBox()
    expect(b).not.toBeNull()
    expect(Math.min(b!.width, b!.height)).toBeGreaterThanOrEqual(44)
  }
  await page.keyboard.press('Escape')
  await expect(optionsMenu(page)).toHaveCount(0)
  await inStage(page, 'set')
  await expect.poll(() => isOn(page, 'Layout')).toBe(true)
  await press(page, 'Lit')
  await expect.poll(() => isOn(page, 'Lit')).toBe(true)
  await expect.poll(() => isOn(page, 'Layout')).toBe(false)
  await press(page, 'Clay')
  await expect.poll(() => isOn(page, 'Clay')).toBe(true)
  await press(page, 'Clay')
  await expect.poll(() => isOn(page, 'Clay')).toBe(false)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled() // view state is not undoable
})
