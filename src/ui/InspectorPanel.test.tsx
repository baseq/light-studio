// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import userEvent from '@testing-library/user-event'
import { addNode, setTransform } from '../core/scene/edit'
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

describe('rotation fields at X = 90 (gimbal lock in the readback)', () => {
  const value = (label: string) => Number((screen.getByLabelText(label) as HTMLInputElement).value)
  const quatOf = (deg: { x: number; y: number; z: number }) =>
    new THREE.Quaternion().setFromEuler(new THREE.Euler(deg.x * DEG, deg.y * DEG, deg.z * DEG, 'YXZ'))
  const DEG = Math.PI / 180
  const expectStored = (deg: { x: number; y: number; z: number }) => {
    const q = S().doc.nodes.p!.transform.rotation
    const e = quatOf(deg)
    // q and -q are the same rotation
    const sign = Math.sign(q.x * e.x + q.y * e.y + q.z * e.z + q.w * e.w) || 1
    for (const k of ['x', 'y', 'z', 'w'] as const) expect(q[k] * sign).toBeCloseTo(e[k], 9)
  }

  it('keeps what was typed: X 90 then Z 30 shows X 90, Y 0, Z 30', async () => {
    useEditorStore.getState().select('p')
    render(<InspectorPanel />)
    await commit('Rotation X', '90')
    await commit('Rotation Z', '30')
    expect([value('Rotation X'), value('Rotation Y'), value('Rotation Z')]).toEqual([90, 0, 30])
    expectStored({ x: 90, y: 0, z: 30 })
  })

  it('shows the computed readback once the rotation is changed another way', async () => {
    useEditorStore.getState().select('p')
    render(<InspectorPanel />)
    await commit('Rotation X', '90')
    await commit('Rotation Z', '30')
    const q = quatOf({ x: 0, y: 45, z: 0 })
    act(() => S().apply((d) => setTransform(d, null, 'p', { ...d.nodes.p!.transform, rotation: { x: q.x, y: q.y, z: q.z, w: q.w } })))
    expect([value('Rotation X'), value('Rotation Y'), value('Rotation Z')]).toEqual([0, 45, 0])
    act(() => S().undo())
    expect(value('Rotation X')).toBe(90) // back to the typed rotation's quaternion
    expect([value('Rotation Y'), value('Rotation Z')]).toEqual([0, 30])
  })

  it('a typed rotation does not leak to another node', async () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box 2'), id: 'p2' }))
    useEditorStore.getState().select('p')
    render(<InspectorPanel />)
    await commit('Rotation Y', '30')
    act(() => useEditorStore.getState().select('p2'))
    expect([value('Rotation X'), value('Rotation Y'), value('Rotation Z')]).toEqual([0, 0, 0])
  })
})
