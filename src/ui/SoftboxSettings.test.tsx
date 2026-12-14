// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { stopsLabel } from '../core/light/meter'
import { apparentSizeDeg, SOFTBOX_DEFAULTS, softboxOutputFactor, type Softbox } from '../core/light/modifiers/softbox'
import { aimRotation } from '../core/scene/aim'
import { addNode } from '../core/scene/edit'
import { distanceToTarget, tiltOf } from '../core/scene/lampPosition'
import { createEmptyScene, createLight } from '../core/schema/factory'
import type { LightNode, Vec3 } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { SelectedSettings } from './testing/SelectedSettings'

const S = () => useDocumentStore.getState()
const light = () => S().doc.nodes.L as LightNode
const box = () => light().modifier as Softbox

const AT = { x: 0, y: 2, z: 3 }
const SUBJECT = { x: 0, y: 1, z: 0 }

function load(boxPatch: Partial<Softbox> = {}, target: Vec3 | null = SUBJECT) {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  const base = createLight('mono', 'L')
  const rotation = target ? aimRotation(AT, target) : base.transform.rotation
  S().apply((d) =>
    addNode(d, { ...base, id: 'L', intensity: 20000, target, transform: { ...base.transform, position: AT, rotation }, modifier: { ...SOFTBOX_DEFAULTS, ...boxPatch } }),
  )
  S().load(S().doc)
  useEditorStore.setState({ selectedId: 'L' })
  render(<SelectedSettings />)
}

async function typeInto(label: string, text: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, `${text}{Enter}`)
}

it('groups appear in the spec order', () => {
  load()
  const groups = within(screen.getByRole('group', { name: 'Soft box settings' }))
    .getAllByRole('group')
    .map((g) => g.getAttribute('aria-label'))
    .filter((n) => ['Shape', 'Dimensions', 'Diffusion', 'Interior', 'Light control', 'Position'].includes(n ?? ''))
  expect(groups).toEqual(['Shape', 'Dimensions', 'Diffusion', 'Interior', 'Light control', 'Position'])
  const shape = within(screen.getByRole('group', { name: 'Shape' }))
  for (const name of ['Rectangle', 'Square', 'Octagonal', 'Strip', 'Parabolic']) expect(shape.getByRole('button', { name })).toBeInTheDocument()
  expect(shape.getByRole('button', { name: 'Rectangle' })).toHaveAttribute('aria-pressed', 'true')
  for (const label of ['Width (cm)', 'Height (cm)', 'Depth (cm)', 'Keep aspect ratio', 'Front diffusion', 'Inner diffusion', 'Diffusion strength', 'Reflective efficiency', 'Honeycomb grid', 'Spill control', 'Distance to subject', 'Rotation', 'Tilt', 'Show box in picture'])
    expect(screen.getByLabelText(label)).toBeInTheDocument()
  // Show box in picture sits in Dimensions.
  expect(within(screen.getByRole('group', { name: 'Dimensions' })).getByLabelText('Show box in picture')).toBeChecked()
})

it('picking a shape sets its default size', async () => {
  load()
  await userEvent.setup().click(screen.getByRole('button', { name: 'Parabolic' }))
  expect(box()).toMatchObject({ shape: 'parabolic', widthCm: 120, heightCm: 120, depthCm: 90 })
  await userEvent.setup().click(screen.getByRole('button', { name: 'Octagonal' }))
  expect(box()).toMatchObject({ shape: 'octagon', widthCm: 120, heightCm: 120, depthCm: 45 })
  // A square is locked 1:1: Keep aspect ratio shows on and is not offered.
  await userEvent.setup().click(screen.getByRole('button', { name: 'Square' }))
  expect(box()).toMatchObject({ shape: 'square', widthCm: 90, heightCm: 90 })
  expect(screen.getByLabelText('Keep aspect ratio')).toBeChecked()
  expect(screen.getByLabelText('Keep aspect ratio')).toBeDisabled()
  await typeInto('Width (cm) value', '150')
  expect(box()).toMatchObject({ widthCm: 150, heightCm: 150 })
})

it('picking White sets reflective efficiency to 80%', async () => {
  load({ reflectiveEfficiency: 0.6 })
  await userEvent.setup().click(screen.getByRole('button', { name: 'White' }))
  expect(box()).toMatchObject({ interior: 'white', reflectiveEfficiency: 0.8 })
  expect(screen.getByLabelText('Reflective efficiency value')).toHaveValue('80')
  await typeInto('Reflective efficiency value', '72')
  expect(box().reflectiveEfficiency).toBeCloseTo(0.72, 9)
  await userEvent.setup().click(screen.getByRole('button', { name: 'Silver' }))
  expect(box()).toMatchObject({ interior: 'silver', reflectiveEfficiency: 0.9 })
})

it('grid angles and spill control are disabled without a grid', async () => {
  load()
  const control = within(screen.getByRole('group', { name: 'Light control' }))
  for (const name of ['20°', '30°', '40°', '50°']) expect(control.getByRole('button', { name })).toBeDisabled()
  expect(control.getByLabelText('Spill control')).toBeDisabled()
  expect(control.getByLabelText('Spill control value')).toBeDisabled()
  await userEvent.setup().click(control.getByLabelText('Honeycomb grid'))
  expect(box().grid).toBe(true)
  for (const name of ['20°', '30°', '40°', '50°']) expect(control.getByRole('button', { name })).toBeEnabled()
  expect(control.getByLabelText('Spill control')).toBeEnabled()
  expect(control.getByLabelText('Spill control value')).toBeEnabled()
  expect(control.getByRole('button', { name: '40°' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.setup().click(control.getByRole('button', { name: '20°' }))
  expect(box().gridDeg).toBe(20)
})

it('Keep aspect ratio at the edge clamps both sides', async () => {
  load({ widthCm: 90, heightCm: 180 })
  await userEvent.setup().click(screen.getByLabelText('Keep aspect ratio'))
  expect(box().keepAspect).toBe(true)
  await typeInto('Width (cm) value', '200')
  expect(box()).toMatchObject({ widthCm: 100, heightCm: 200 })
  // Without the lock each side moves on its own.
  await userEvent.setup().click(screen.getByLabelText('Keep aspect ratio'))
  await typeInto('Height (cm) value', '50')
  expect(box()).toMatchObject({ widthCm: 100, heightCm: 50 })
})

it('diffusion toggles and strength, rotation and show box write the box', async () => {
  load({ grid: true })
  const user = userEvent.setup()
  await user.click(screen.getByLabelText('Front diffusion'))
  await user.click(screen.getByLabelText('Inner diffusion'))
  await typeInto('Diffusion strength value', '40')
  await typeInto('Spill control value', '25')
  await typeInto('Depth (cm) value', '60')
  await typeInto('Rotation value', '90')
  await user.click(screen.getByLabelText('Show box in picture'))
  expect(box()).toMatchObject({ frontDiffusion: false, innerDiffusion: false, depthCm: 60, rollDeg: 90, showBody: false })
  expect(box().diffusionStrength).toBeCloseTo(0.4, 9)
  expect(box().spillControl).toBeCloseTo(0.25, 9)
})

it('a slider drag previews live and is one undo step', () => {
  load()
  const range = screen.getByLabelText('Depth (cm)')
  fireEvent.input(range, { target: { value: '50' } })
  expect(box().depthCm).toBe(50) // live
  fireEvent.input(range, { target: { value: '70' } })
  fireEvent.change(range, { target: { value: '70' } })
  expect(box().depthCm).toBe(70)
  S().undo()
  expect(box().depthCm).toBe(45)
  expect(S().canUndo).toBe(false)
})

it('read-outs: light leaving the box and apparent size', () => {
  load({ grid: true, gridDeg: 30 })
  const b = box()
  const f = softboxOutputFactor(b)
  expect(screen.getByLabelText('Light leaving the box')).toHaveTextContent(`${Number((20000 * f).toPrecision(3))} lm · ${stopsLabel(Math.log2(f))}`)
  expect(stopsLabel(Math.log2(f))).toMatch(/^−/)
  const d = distanceToTarget(light())!
  expect(screen.getByLabelText('Apparent size at subject')).toHaveTextContent(`${Math.round(apparentSizeDeg(b, d))}°`)
})

it('Distance to subject and Tilt move the lamp, aimed at its subject', async () => {
  load()
  expect(screen.getByLabelText('Distance to subject value')).toHaveValue(String(Number(Math.hypot(1, 3).toFixed(2))))
  await typeInto('Distance to subject value', '2')
  expect(distanceToTarget(light())).toBeCloseTo(2, 6)
  expect(light().modifier).toEqual(SOFTBOX_DEFAULTS) // the lamp moved, not the box
  await typeInto('Tilt value', '45')
  expect(tiltOf(light())).toBeCloseTo(45, 6)
  expect(distanceToTarget(light())).toBeCloseTo(2, 6)
})

it('Distance to subject is disabled for a free lamp', async () => {
  load({}, null)
  expect(screen.getByLabelText('Distance to subject')).toBeDisabled()
  expect(screen.getByLabelText('Distance to subject value')).toBeDisabled()
  expect(screen.getByLabelText('Apparent size at subject')).toHaveTextContent('—')
  // Tilt pitches a free lamp.
  expect(screen.getByLabelText('Tilt')).toBeEnabled()
  await typeInto('Tilt value', '30')
  expect(tiltOf(light())).toBeCloseTo(30, 6)
  expect(light().transform.position).toEqual(AT)
})
