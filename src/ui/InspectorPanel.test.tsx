// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { InspectorPanel } from './InspectorPanel'

const S = () => useDocumentStore.getState()
const prop = { ...createProp('box', 'Box 1'), id: 'p' }
prop.transform.position = { x: 0, y: 0, z: 0 }

async function commit(label: string, text: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, `${text}{Enter}`)
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, prop))
  // loading starts a clean history; the add above is a history entry, so clear it again
  S().load(S().doc)
})

it('shows "Nothing selected" with no selection', () => {
  render(<InspectorPanel />)
  expect(screen.getByText('Nothing selected')).toBeInTheDocument()
})

it('shows the node name', () => {
  useEditorStore.getState().select('p')
  render(<InspectorPanel />)
  expect(screen.getByLabelText('Name')).toHaveValue('Box 1')
})

it('editing Position X is one undoable edit', async () => {
  useEditorStore.getState().select('p')
  render(<InspectorPanel />)
  await commit('Position X', '1.5')
  expect(S().doc.nodes.p!.transform.position.x).toBe(1.5)
  expect(S().canUndo).toBe(true)
  S().undo()
  expect(S().doc.nodes.p!.transform.position.x).toBe(0)
  expect(S().canUndo).toBe(false)
})

it('rejects zero scale and creates no history entry', async () => {
  useEditorStore.getState().select('p')
  render(<InspectorPanel />)
  await commit('Scale X', '0')
  expect(S().doc.nodes.p!.transform.scale.x).toBe(1)
  expect(S().canUndo).toBe(false)
  expect(screen.getByLabelText('Scale X')).toHaveValue('1')
})

it('rotation round-trips through degrees', async () => {
  useEditorStore.getState().select('p')
  render(<InspectorPanel />)
  await commit('Rotation Y', '90')
  expect(screen.getByLabelText('Rotation Y')).toHaveValue('90')
  const q = S().doc.nodes.p!.transform.rotation
  expect(q.y).toBeCloseTo(Math.SQRT1_2)
  expect(q.w).toBeCloseTo(Math.SQRT1_2)
})

it('delete removes the node and clears the selection', async () => {
  useEditorStore.getState().select('p')
  render(<InspectorPanel />)
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(S().doc.nodes.p).toBeUndefined()
  expect(useEditorStore.getState().selectedId).toBeNull()
  expect(await screen.findByText('Nothing selected')).toBeInTheDocument()
})

it('duplicate selects the copy', async () => {
  useEditorStore.getState().select('p')
  render(<InspectorPanel />)
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
  expect(Object.keys(S().doc.nodes)).toHaveLength(2)
  expect(useEditorStore.getState().selectedId).not.toBe('p')
})
