// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { addAsset, addNode } from '../core/scene/edit'
import { createCamera, createEmptyScene, createModel } from '../core/schema/factory'
import { setModelStatus } from '../engine/assets/modelStatus'
import { useDocumentStore } from '../store/documentStore'
import { HierarchyPanel } from './HierarchyPanel'

beforeEach(() => {
  useDocumentStore.getState().load(createEmptyScene('t', 0))
  useDocumentStore.getState().apply((d) => addAsset(d, { id: 'a'.repeat(64), kind: 'model', name: 'c.glb', ext: 'glb', bytes: 1 }))
  useDocumentStore.getState().apply((d) => addNode(d, { ...createModel('a'.repeat(64), 'Chair'), id: 'M' }))
})

it('shows "Missing file" only for a model whose file is missing, not for one that is loading', () => {
  render(<HierarchyPanel />)
  act(() => setModelStatus('M', { state: 'loading' }))
  expect(screen.queryByLabelText('Missing file')).toBeNull()
  act(() => setModelStatus('M', { state: 'missing' }))
  expect(screen.getByLabelText('Missing file')).toBeInTheDocument()
  act(() => setModelStatus('M', null))
})

it('lists a camera node by its name', () => {
  useDocumentStore.getState().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'C' }))
  render(<HierarchyPanel />)
  expect(screen.getByRole('treeitem', { name: 'Camera 1' })).toBeInTheDocument()
})

it('marks the active camera, and only it, with an icon named "Active camera"', () => {
  useDocumentStore.getState().apply((d) => {
    addNode(d, { ...createCamera('Camera 1'), id: 'C1' })
    addNode(d, { ...createCamera('Camera 2'), id: 'C2' })
    d.activeCameraId = 'C2'
  })
  render(<HierarchyPanel />)
  const marks = screen.getAllByRole('img', { name: 'Active camera' })
  expect(marks).toHaveLength(1)
  expect(screen.getByRole('treeitem', { name: 'Camera 2' })).toContainElement(marks[0] as HTMLElement)
  act(() => useDocumentStore.getState().apply((d) => void (d.activeCameraId = null)))
  expect(screen.queryByRole('img', { name: 'Active camera' })).toBeNull()
})
