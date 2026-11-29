// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { addNode, addShot, removeShot, setTransform, setVisible } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import { IDENTITY_TRANSFORM } from '../core/schema/types'
import { useDocumentStore } from './documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from './editorStore'
import { activeShot, useResolvedNode } from './resolvedNode'
import type { PlacedNode } from '../core/schema/types';

const S = () => useDocumentStore.getState()
const moved = (x: number) => ({ ...IDENTITY_TRANSFORM, position: { x, y: 0, z: 0 } })

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => {
    addNode(d, { ...createProp('box', 'A'), id: 'A' })
    addNode(d, { ...createProp('box', 'B'), id: 'B' })
    addShot(d, { id: 's1', name: 'S', notes: '', cameraId: null, overrides: {} }, null)
  })
})

describe('activeShot', () => {
  it('is null with no active shot', () => {
    expect(activeShot()).toBeNull()
  })
  it('is the active shot while it exists, and null once it is removed', () => {
    useEditorStore.setState({ activeShotId: 's1' })
    expect(activeShot()).toBe('s1')
    S().apply((d) => removeShot(d, 's1'))
    expect(activeShot()).toBeNull()
  })
})

describe('useResolvedNode', () => {
  it('shows the active shot override and falls back to the base when the shot goes away', () => {
    S().apply((d) => {
      setTransform(d, 's1', 'A', moved(7))
      setVisible(d, 's1', 'A', false)
    })
    useEditorStore.setState({ activeShotId: 's1' })
    const { result } = renderHook(() => useResolvedNode('A'))
    expect(result.current).toMatchObject({ visible: false, transform: moved(7) })
    act(() => S().apply((d) => removeShot(d, 's1')))
    expect(result.current).toMatchObject({ visible: true, transform: (S().doc.nodes.A as PlacedNode).transform })
  })
  it('keeps the same object while unrelated data changes', () => {
    S().apply((d) => setVisible(d, 's1', 'A', false))
    useEditorStore.setState({ activeShotId: 's1' })
    const { result } = renderHook(() => useResolvedNode('A'))
    const first = result.current
    act(() => S().apply((d) => setTransform(d, null, 'B', moved(3))))
    act(() => S().apply((d) => setVisible(d, 's1', 'B', false)))
    expect(result.current).toBe(first)
  })
  it('is undefined for an unknown node', () => {
    const { result } = renderHook(() => useResolvedNode('nope'))
    expect(result.current).toBeUndefined()
  })
})
