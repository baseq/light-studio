// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LIGHT_PRESETS } from '../core/light/presets'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createLight, createProp } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { Toolbar } from './Toolbar'

const S = () => useDocumentStore.getState()

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => {
    addNode(d, { ...createProp('box', 'B'), id: 'B' })
    addNode(d, { ...createLight('spot', 'L'), id: 'L' })
  })
})

it('the Add menu lists the six light presets by label and adds one', async () => {
  render(<Toolbar />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(LIGHT_PRESETS).toHaveLength(6)
  for (const p of LIGHT_PRESETS) expect(screen.getByRole('button', { name: p.label })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Fresnel spot' }))
  expect(Object.values(S().doc.nodes).some((n) => n.name === 'Fresnel spot 1')).toBe(true)
  expect(useEditorStore.getState().viewMode).toBe('lit')
})

it('the Scale button is disabled while a light is selected, and only then', async () => {
  render(<Toolbar />)
  const scale = screen.getByRole('button', { name: 'Scale' })
  expect(scale).toBeEnabled()
  useEditorStore.getState().select('B')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeEnabled()
  useEditorStore.getState().select('L')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  useEditorStore.getState().select('B')
  expect(await screen.findByRole('button', { name: 'Scale' })).toBeEnabled()
})
