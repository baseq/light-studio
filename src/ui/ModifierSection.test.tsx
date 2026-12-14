// @vitest-environment jsdom
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SOFTBOX_DEFAULTS } from '../core/light/modifiers/softbox'
import { addNode, updateNode } from '../core/scene/edit'
import { parseScene, serializeScene } from '../core/schema/parse'
import { createEmptyScene, createLight } from '../core/schema/factory'
import type { LightNode, LightType } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { SelectedSettings } from './testing/SelectedSettings'

const S = () => useDocumentStore.getState()
const light = () => S().doc.nodes.L as LightNode
const section = () => screen.getByRole('group', { name: 'Modifier' })

function load(type: LightType, patch: Partial<LightNode> = {}) {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createLight(type, 'L'), id: 'L', name: 'Key', ...patch }))
  S().load(S().doc) // a clean history
  useEditorStore.setState({ selectedId: 'L' })
}

const undoDepth = () => {
  let n = 0
  while (S().canUndo) {
    S().undo()
    n++
  }
  return n
}

async function addSoftbox() {
  const user = userEvent.setup()
  await user.click(within(section()).getByRole('button', { name: 'Add modifier' }))
  await user.click(within(section()).getByRole('button', { name: 'Soft box' }))
}

it('a monolight offers Add modifier; a panel, a bulb and a sun show no Modifier section', () => {
  for (const type of ['mono', 'spot'] as const) {
    load(type)
    const r = render(<SelectedSettings />)
    expect(within(section()).getByRole('button', { name: 'Add modifier' })).toBeInTheDocument()
    expect(within(section()).queryByRole('button', { name: 'Remove' })).toBeNull()
    r.unmount()
  }
  for (const type of ['panel', 'point', 'sun'] as const) {
    load(type)
    const r = render(<SelectedSettings />)
    expect(screen.queryByRole('group', { name: 'Modifier' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add modifier' })).toBeNull()
    r.unmount()
  }
  // A panel keeps its note.
  load('panel')
  render(<SelectedSettings />)
  expect(screen.getByText('Panels do not cast shadows in this version.')).toBeInTheDocument()
})

it('Add modifier → Soft box fits the defaults in one undo step', async () => {
  load('mono')
  render(<SelectedSettings />)
  await addSoftbox()
  expect(light().modifier).toEqual(SOFTBOX_DEFAULTS)
  expect(within(section()).getByText('Soft box')).toBeInTheDocument()
  expect(within(section()).getByLabelText('Soft box on')).toBeChecked()
  // Its own name, apart from the lamp's On (its visible text stays "On").
  expect(screen.getAllByRole('checkbox', { name: 'On' })).toHaveLength(1)
  expect(within(section()).getByText('On')).toBeInTheDocument()
  for (const name of ['Replace', 'Reset to defaults', 'Remove']) expect(within(section()).getByRole('button', { name })).toBeInTheDocument()
  expect(undoDepth()).toBe(1)
  expect(light().modifier).toBeNull()
})

it('On turns the box off and back on, keeping its settings', async () => {
  load('mono', { modifier: { ...SOFTBOX_DEFAULTS, widthCm: 60 } })
  render(<SelectedSettings />)
  const user = userEvent.setup()
  await user.click(within(section()).getByLabelText('Soft box on'))
  expect(light().modifier).toEqual({ ...SOFTBOX_DEFAULTS, widthCm: 60, enabled: false })
  // Off, the lamp is bare: its cone is back.
  expect(screen.getByLabelText('Cone angle')).toBeInTheDocument()
  await user.click(within(section()).getByLabelText('Soft box on'))
  expect(light().modifier).toEqual({ ...SOFTBOX_DEFAULTS, widthCm: 60 })
  expect(screen.queryByLabelText('Cone angle')).toBeNull()
})

it('Remove says what it did and Undo brings the same box back', async () => {
  const box = { ...SOFTBOX_DEFAULTS, shape: 'strip' as const, widthCm: 30, heightCm: 150, grid: true }
  load('mono', { modifier: box })
  render(<SelectedSettings />)
  await userEvent.setup().click(within(section()).getByRole('button', { name: 'Remove' }))
  expect(light().modifier).toBeNull()
  expect(useEditorStore.getState().notice).toEqual({ text: 'Removed the soft box from Key', undo: true })
  expect(within(section()).getByRole('button', { name: 'Add modifier' })).toBeInTheDocument()
  act(() => S().undo())
  expect(light().modifier).toEqual(box)
  expect(S().canUndo).toBe(false)
})

it('removing a base box drops shot overrides of it', async () => {
  load('mono', { modifier: { ...SOFTBOX_DEFAULTS } })
  S().apply((d) => {
    d.shots.s1 = { id: 's1', name: 'S1', notes: '', cameraId: null, overrides: {} }
    d.shotOrder.push('s1')
    updateNode(d, 's1', 'L', { modifier: { ...SOFTBOX_DEFAULTS, grid: true } })
  })
  render(<SelectedSettings />)
  await userEvent.setup().click(within(section()).getByRole('button', { name: 'Remove' }))
  expect(light().modifier).toBeNull()
  expect(S().doc.shots.s1!.overrides.L).toBeUndefined()
  expect(parseScene(serializeScene(S().doc)).ok).toBe(true)
})

it('in a shot, the settings write the shot’s override, as the light’s sliders do', async () => {
  load('mono', { modifier: { ...SOFTBOX_DEFAULTS } })
  S().apply((d) => {
    d.shots.s1 = { id: 's1', name: 'S1', notes: '', cameraId: null, overrides: {} }
    d.shotOrder.push('s1')
  })
  useEditorStore.setState({ activeShotId: 's1' })
  render(<SelectedSettings />)
  const user = userEvent.setup()
  await user.click(screen.getByLabelText('Honeycomb grid'))
  expect(light().modifier).toEqual(SOFTBOX_DEFAULTS)
  expect(S().doc.shots.s1!.overrides.L!.modifier).toEqual({ ...SOFTBOX_DEFAULTS, grid: true })
  await user.click(within(section()).getByRole('button', { name: 'Remove' }))
  expect(light().modifier).toEqual(SOFTBOX_DEFAULTS)
  expect(S().doc.shots.s1!.overrides.L!.modifier).toBeNull()
})

it('Reset to defaults keeps the shape and showBody', async () => {
  load('mono', { modifier: { ...SOFTBOX_DEFAULTS, shape: 'octagon', widthCm: 150, heightCm: 150, grid: true, rollDeg: 45, showBody: false, interior: 'white', reflectiveEfficiency: 0.5 } })
  render(<SelectedSettings />)
  await userEvent.setup().click(within(section()).getByRole('button', { name: 'Reset to defaults' }))
  expect(light().modifier).toEqual({ ...SOFTBOX_DEFAULTS, shape: 'octagon', widthCm: 120, heightCm: 120, showBody: false })
  expect(undoDepth()).toBe(1)
})

it('Replace picks a modifier type and fits it at its defaults in one undo step', async () => {
  load('mono', { modifier: { ...SOFTBOX_DEFAULTS, shape: 'strip', widthCm: 30, grid: true } })
  render(<SelectedSettings />)
  const user = userEvent.setup()
  await user.click(within(section()).getByRole('button', { name: 'Replace' }))
  await user.click(within(section()).getByRole('button', { name: 'Soft box' }))
  expect(light().modifier).toEqual(SOFTBOX_DEFAULTS)
  expect(undoDepth()).toBe(1)
})

it('a Fresnel keeps its cone and edge through add and remove', async () => {
  load('spot', { coneDeg: 30, penumbra: 0.2 })
  render(<SelectedSettings />)
  expect(screen.getByLabelText('Cone angle')).toBeInTheDocument()
  await addSoftbox()
  expect(screen.queryByLabelText('Cone angle')).toBeNull()
  expect(screen.queryByLabelText('Edge softness')).toBeNull()
  expect(screen.queryByLabelText('Beam centre')).toBeNull()
  // A lamp's shadow controls stay with a box fitted.
  expect(screen.getByLabelText('Cast shadows')).toBeInTheDocument()
  await userEvent.setup().click(within(section()).getByRole('button', { name: 'Remove' }))
  expect(light()).toMatchObject({ coneDeg: 30, penumbra: 0.2 })
  expect(screen.getByLabelText('Cone angle')).toBeInTheDocument()
  expect(screen.getByLabelText('Edge softness')).toBeInTheDocument()
})

it('read-only: the modifier controls are disabled', () => {
  load('mono', { modifier: { ...SOFTBOX_DEFAULTS } })
  S().setReadOnly(true)
  render(<SelectedSettings />)
  for (const name of ['Replace', 'Reset to defaults', 'Remove']) expect(within(section()).getByRole('button', { name })).toBeDisabled()
  expect(within(section()).getByLabelText('Soft box on')).toBeDisabled()
})
