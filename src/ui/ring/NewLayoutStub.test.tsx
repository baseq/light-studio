// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { addNode } from '../../core/scene/edit'
import { createEmptyScene, createProp } from '../../core/schema/factory'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { NewLayoutStub } from './NewLayoutStub'

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  useDocumentStore.getState().load(createEmptyScene('t', 0))
})

const open = (nodeId: string | null) =>
  act(() => useEditorStore.getState().openRing({ kind: nodeId === null ? 'add' : 'object', at: { x: 300, y: 300 }, nodeId, floorPoint: null, pointerId: null }))

it('shows nothing until a ring opens, then the add ring; a pick closes it', () => {
  render(<NewLayoutStub />)
  expect(screen.queryByRole('menu')).toBeNull()
  open(null)
  expect(screen.getByRole('menu', { name: 'Add' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sphere' }))
  expect(useEditorStore.getState().ring).toBeNull()
  expect(screen.queryByRole('menu')).toBeNull()
})

it('names an object ring after its node, and Escape closes it', () => {
  const box = createProp('box', 'Table')
  useDocumentStore.getState().apply((d) => addNode(d, box))
  render(<NewLayoutStub />)
  open(box.id)
  expect(screen.getByRole('menu', { name: 'Table' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(useEditorStore.getState().ring).toBeNull()
})
