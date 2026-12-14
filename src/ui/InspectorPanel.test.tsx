// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Profiler } from 'react'
import * as THREE from 'three'
import userEvent from '@testing-library/user-event'
import { addNode, addShot, setTransform, updateNode } from '../core/scene/edit'
import { createBoard, createCamera, createFrame, createEmptyScene, createLight, createModel, createProp, createWall } from '../core/schema/factory'
import { resolveNode } from '../core/scene/resolve'
import { setModelStatus } from '../engine/assets/modelStatus'
import type { BoardNode, FrameNode, PropNode, WallNode, PlacedNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { SelectedSettings } from './testing/SelectedSettings'
import { registerObject } from '../engine/objectRegistry'
import type { ObstacleBox } from '../engine/obstacleBoxes'
import { setTarget } from '../core/scene/edit'
import { AIMED_ROTATE_REASON } from './aimLock'

const S = () => useDocumentStore.getState()
const obstacles = vi.hoisted(() => ({ boxes: null as ObstacleBox[] | null }))
vi.mock('../engine/obstacleBoxes', () => ({ getObstacleBoxes: () => obstacles.boxes }))
afterEach(() => {
  obstacles.boxes = null
})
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

it('shows the node name', () => {
  useEditorStore.getState().select('p')
  render(<SelectedSettings />)
  expect(screen.getByLabelText('Name')).toHaveValue('Box 1')
})

describe('the fields follow a drag (live-fields design, rule 1)', () => {
  it('while a drag readout shows, Position, Rotation and Size show the dragged object; on release, the saved values', () => {
    const o = new THREE.Group()
    o.position.set(0, 0, 0)
    const off = registerObject('p', o)
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Position X')).toHaveValue('0')
    act(() => {
      o.position.set(1.5, 0, 0)
      o.rotation.set(0, Math.PI / 2, 0)
      o.scale.set(2, 1, 1)
      useEditorStore.getState().setDragReadout('+1.50 m along X')
    })
    expect(screen.getByLabelText('Position X')).toHaveValue('1.5')
    expect(screen.getByLabelText('Rotation Y')).toHaveValue('90')
    expect(screen.getByLabelText('Width')).toHaveValue('2')
    // The document is untouched while dragging.
    expect((S().doc.nodes.p as PlacedNode).transform.position.x).toBe(0)
    act(() => useEditorStore.getState().setDragReadout(null))
    expect(screen.getByLabelText('Position X')).toHaveValue('0')
    expect(screen.getByLabelText('Width')).toHaveValue('1')
    off()
  })
  it('a drag of another object leaves the selection’s fields as saved', () => {
    const o = new THREE.Group()
    const off = registerObject('p', o)
    S().apply((d) => addNode(d, { ...createProp('box', 'Other'), id: 'q' }))
    const q = new THREE.Group()
    const offQ = registerObject('q', q)
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    act(() => {
      q.position.set(3, 0, 0)
      useEditorStore.getState().setDragReadout('+3.00 m along X')
    })
    expect(screen.getByLabelText('Position X')).toHaveValue('0')
    off()
    offQ()
  })
})

describe('the fields’ rounding (live-fields design, rule 2)', () => {
  it('shows metres to 2 decimals and degrees to 1, keeping the full value; an unchanged field commits nothing', async () => {
    S().apply((d) => setTransform(d, null, 'p', { position: { x: -1.249, y: 0, z: 0.125 }, rotation: { x: 0, y: Math.sin((45.665 * Math.PI) / 360), z: 0, w: Math.cos((45.665 * Math.PI) / 360) }, scale: { x: 0.3754, y: 1, z: 1 } }))
    S().load(S().doc)
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Position X')).toHaveValue('-1.25')
    expect(screen.getByLabelText('Position Z')).toHaveValue('0.13')
    expect(screen.getByLabelText('Rotation Y')).toHaveValue('45.7')
    expect(screen.getByLabelText('Width')).toHaveValue('0.38')
    await commit('Position X', '-1.25')
    // Typing what is shown changes nothing: -1.249 stays.
    expect((S().doc.nodes.p as PlacedNode).transform.position.x).toBe(-1.249)
    expect(S().canUndo).toBe(false)
  })
})

it('editing Position X is one undoable edit', async () => {
  useEditorStore.getState().select('p')
  render(<SelectedSettings />)
  await commit('Position X', '1.5')
  expect((S().doc.nodes.p as PlacedNode).transform.position.x).toBe(1.5)
  expect(S().canUndo).toBe(true)
  S().undo()
  expect((S().doc.nodes.p as PlacedNode).transform.position.x).toBe(0)
  expect(S().canUndo).toBe(false)
})

describe('Size (m) (size-in-metres design)', () => {
  const placed = () => S().doc.nodes.p as PlacedNode
  const standOnFloor = () => {
    S().apply((d) => setTransform(d, null, 'p', { ...placed().transform, position: { x: 0.3, y: 0.5, z: -0.2 } }))
    S().load(S().doc)
  }
  it('a box shows Width, Depth and Height of 1 m and no Scale fields', () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    expect(screen.getByText('Size (m)')).toBeInTheDocument()
    for (const label of ['Width', 'Depth', 'Height']) expect(screen.getByLabelText(label)).toHaveValue('1')
    for (const axis of ['X', 'Y', 'Z']) expect(screen.queryByLabelText(`Scale ${axis}`)).toBeNull()
  })
  it('typing Height 0.75 on a box on the floor makes it 0.75 m tall, still on the floor, in one undo step', async () => {
    standOnFloor()
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Height', '0.75')
    expect(placed().transform.scale.y).toBeCloseTo(0.75, 9)
    expect(placed().transform.position).toEqual({ x: 0.3, y: expect.closeTo(0.375, 9), z: -0.2 })
    act(() => S().undo())
    expect(placed().transform.scale.y).toBe(1)
    expect(placed().transform.position.y).toBe(0.5)
    expect(S().canUndo).toBe(false)
  })
  it('Width and Depth set the X and Z scale and keep the bottom', async () => {
    standOnFloor()
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Width', '1.6')
    await commit('Depth', '0.8')
    expect(placed().transform.scale).toEqual({ x: expect.closeTo(1.6, 9), y: 1, z: expect.closeTo(0.8, 9) })
    expect(placed().transform.position.y).toBeCloseTo(0.5, 9)
  })
  it('a plane shows Width and Height only', () => {
    S().apply((d) => addNode(d, { ...createProp('plane', 'Plane 1'), id: 'pl' }))
    useEditorStore.getState().select('pl')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Width')).toBeInTheDocument()
    expect(screen.getByLabelText('Height')).toBeInTheDocument()
    expect(screen.queryByLabelText('Depth')).toBeNull()
  })
  it('a size below the minimum, or zero, is refused with no history entry', async () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Width', '0.0001')
    await commit('Width', '0')
    expect(placed().transform.scale.x).toBe(1)
    expect(S().canUndo).toBe(false)
    expect(screen.getByLabelText('Width')).toHaveValue('1')
  })
  it('a size typed in a shot keeps the bottom in that shot, and leaves the base alone', async () => {
    standOnFloor()
    S().apply((d) => addShot(d, { id: 'shot', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    useEditorStore.setState({ activeShotId: 'shot' })
    S().apply((d) => setTransform(d, 'shot', 'p', { ...placed().transform, position: { x: 0.3, y: 1.5, z: -0.2 } }))
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Height', '0.5')
    const seen = resolveNode(S().doc, 'shot', 'p') as PlacedNode
    expect(seen.transform.position.y).toBeCloseTo(1.25, 9)
    expect(placed().transform.scale.y).toBe(1)
  })
  it('a model shows dashes, disabled, while its file loads; its loaded size times its scale once it has', () => {
    S().apply((d) => { d.assets['a'.repeat(64)] = { id: 'a'.repeat(64), kind: 'model', name: 'chair.glb', ext: 'glb', bytes: 1 }; addNode(d, { ...createModel('a'.repeat(64), 'Chair'), id: 'm' }) })
    act(() => setModelStatus('m', { state: 'loading' }))
    useEditorStore.getState().select('m')
    render(<SelectedSettings />)
    for (const label of ['Width', 'Depth', 'Height']) {
      expect(screen.getByLabelText(label)).toHaveValue('-')
      expect(screen.getByLabelText(label)).toBeDisabled()
    }
    act(() => setModelStatus('m', { state: 'ready', size: { x: 0.5, y: 0.9, z: 0.6 }, box: { min: { x: -0.25, y: 0, z: -0.3 }, max: { x: 0.25, y: 0.9, z: 0.3 } } }))
    expect(screen.getByLabelText('Height')).toHaveValue('0.9')
    expect(screen.getByLabelText('Height')).toBeEnabled()
    act(() => setModelStatus('m', null))
  })
  it('a model whose file has nothing to measure shows dashes, disabled (final review)', () => {
    S().apply((d) => { d.assets['a'.repeat(64)] = { id: 'a'.repeat(64), kind: 'model', name: 'empty.glb', ext: 'glb', bytes: 1 }; addNode(d, { ...createModel('a'.repeat(64), 'Empty'), id: 'm' }) })
    act(() => setModelStatus('m', { state: 'ready', size: { x: 0, y: 0, z: 0 }, box: { min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } } }))
    useEditorStore.getState().select('m')
    render(<SelectedSettings />)
    for (const label of ['Width', 'Depth', 'Height']) expect(screen.getByLabelText(label)).toBeDisabled()
    act(() => setModelStatus('m', null))
  })
  it('a model keeps its base when its height is typed', async () => {
    S().apply((d) => { d.assets['a'.repeat(64)] = { id: 'a'.repeat(64), kind: 'model', name: 'chair.glb', ext: 'glb', bytes: 1 }; addNode(d, { ...createModel('a'.repeat(64), 'Chair'), id: 'm' }) })
    act(() => setModelStatus('m', { state: 'ready', size: { x: 0.5, y: 0.9, z: 0.6 }, box: { min: { x: -0.25, y: 0.1, z: -0.3 }, max: { x: 0.25, y: 1, z: 0.3 } } }))
    S().apply((d) => setTransform(d, null, 'm', { ...(d.nodes.m as PlacedNode).transform, position: { x: 0, y: 0.5, z: 0 } }))
    useEditorStore.getState().select('m')
    render(<SelectedSettings />)
    await commit('Height', '1.8')
    const m = S().doc.nodes.m as PlacedNode
    expect(m.transform.scale.y).toBeCloseTo(2, 9)
    // Its lowest point was 0.6 m up (its file's box starts 0.1 m above its origin); scaled by 2 it would be 0.7 m: moved down 0.1 m.
    expect(m.transform.position.y).toBeCloseTo(0.4, 9)
    act(() => setModelStatus('m', null))
  })
})

it('rotation round-trips through degrees', async () => {
  useEditorStore.getState().select('p')
  render(<SelectedSettings />)
  await commit('Rotation Y', '90')
  expect(screen.getByLabelText('Rotation Y')).toHaveValue('90')
  const q = (S().doc.nodes.p as PlacedNode).transform.rotation
  expect(q.y).toBeCloseTo(Math.SQRT1_2)
  expect(q.w).toBeCloseTo(Math.SQRT1_2)
})

it('delete removes the node and clears the selection', async () => {
  useEditorStore.getState().select('p')
  render(<SelectedSettings />)
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(S().doc.nodes.p).toBeUndefined()
  expect(useEditorStore.getState().selectedId).toBeNull()
  await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull())
})

it('duplicate selects the copy', async () => {
  useEditorStore.getState().select('p')
  render(<SelectedSettings />)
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
    const q = (S().doc.nodes.p as PlacedNode).transform.rotation
    const e = quatOf(deg)
    // q and -q are the same rotation
    const sign = Math.sign(q.x * e.x + q.y * e.y + q.z * e.z + q.w * e.w) || 1
    for (const k of ['x', 'y', 'z', 'w'] as const) expect(q[k] * sign).toBeCloseTo(e[k], 9)
  }

  it('keeps what was typed: X 90 then Z 30 shows X 90, Y 0, Z 30', async () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Rotation X', '90')
    await commit('Rotation Z', '30')
    expect([value('Rotation X'), value('Rotation Y'), value('Rotation Z')]).toEqual([90, 0, 30])
    expectStored({ x: 90, y: 0, z: 30 })
  })

  it('shows the computed readback once the rotation is changed another way', async () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Rotation X', '90')
    await commit('Rotation Z', '30')
    const q = quatOf({ x: 0, y: 45, z: 0 })
    act(() => S().apply((d) => setTransform(d, null, 'p', { ...(d.nodes.p as PlacedNode).transform, rotation: { x: q.x, y: q.y, z: q.z, w: q.w } })))
    expect([value('Rotation X'), value('Rotation Y'), value('Rotation Z')]).toEqual([0, 45, 0])
    act(() => S().undo())
    expect(value('Rotation X')).toBe(90) // back to the typed rotation's quaternion
    expect([value('Rotation Y'), value('Rotation Z')]).toEqual([0, 30])
  })

  it('a typed rotation does not leak to another node', async () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box 2'), id: 'p2' }))
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Rotation Y', '30')
    act(() => useEditorStore.getState().select('p2'))
    expect([value('Rotation X'), value('Rotation Y'), value('Rotation Z')]).toEqual([0, 0, 0])
  })
})

describe('colour field', () => {
  const pick = (hex: string, steps: string[] = []) => {
    const input = screen.getByLabelText('Colour')
    act(() => {
      for (const step of [...steps, hex]) fireEvent.input(input, { target: { value: step } })
      fireEvent.change(input, { target: { value: hex } })
    })
  }

  it('changes the colour, and still does on the second pick', () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    pick('#0000ff')
    expect((S().doc.nodes.p as PropNode).color).toBe('#0000ff')
    pick('#ff0000')
    expect((S().doc.nodes.p as PropNode).color).toBe('#ff0000')
    expect(screen.getByLabelText('Colour')).toHaveValue('#ff0000')
  })

  it('works after selecting a node with a different colour', () => {
    S().apply((d) => addNode(d, { ...createProp('sphere', 'Sphere 1'), id: 'q', color: '#112233' }))
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    act(() => useEditorStore.getState().select('q'))
    expect(screen.getByLabelText('Colour')).toHaveValue('#112233')
    pick('#00ff00')
    expect((S().doc.nodes.q as PropNode).color).toBe('#00ff00')
    expect((S().doc.nodes.p as PropNode).color).toBe(prop.color)
  })

  it('previews while dragging in the picker and is one undo step', () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    const input = screen.getByLabelText('Colour')
    act(() => {
      fireEvent.input(input, { target: { value: '#101010' } })
    })
    expect((S().doc.nodes.p as PropNode).color).toBe('#101010')
    pick('#0000ff', ['#202020', '#303030'])
    expect((S().doc.nodes.p as PropNode).color).toBe('#0000ff')
    act(() => S().undo())
    expect((S().doc.nodes.p as PropNode).color).toBe(prop.color)
    expect(S().canUndo).toBe(false)
  })

  it('a later edit is not merged into the colour change', async () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    pick('#0000ff')
    await commit('Position X', '2')
    act(() => S().undo())
    expect((S().doc.nodes.p as PlacedNode).transform.position.x).toBe(0)
    expect((S().doc.nodes.p as PropNode).color).toBe('#0000ff')
  })

  it('closing the picker without a change adds no undo step', () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    act(() => {
      fireEvent.blur(screen.getByLabelText('Colour'))
    })
    expect(S().canUndo).toBe(false)
  })
})

it('shows only the common fields for a light, and renaming it works', async () => {
  const light = { ...createLight('spot', 'Key'), id: 'l' }
  S().apply((d) => addNode(d, light))
  useEditorStore.getState().select('l')
  render(<SelectedSettings />)
  expect(screen.getByLabelText('Position X')).toBeInTheDocument()
  expect(screen.getByLabelText('Visible')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Colour')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Drop to floor' })).toBeNull()
  await commit('Name', 'Fill')
  expect(S().doc.nodes.l!.name).toBe('Fill')
})

it('a reference ball shows its surface as read-only text and no colour; a painted prop shows colour', () => {
  S().apply((d) => addNode(d, { ...createProp('sphere', 'Chrome ball 1'), id: 'c', surface: 'chrome' }))
  S().apply((d) => addNode(d, { ...createProp('sphere', 'Grey ball 1'), id: 'g', surface: 'grey18' }))
  useEditorStore.getState().select('c')
  const r = render(<SelectedSettings />)
  expect(screen.getByLabelText('Surface')).toHaveTextContent('Chrome ball')
  expect(screen.queryByLabelText('Colour')).toBeNull()
  act(() => useEditorStore.getState().select('g'))
  expect(screen.getByLabelText('Surface')).toHaveTextContent('18% grey ball')
  act(() => useEditorStore.getState().select('p'))
  expect(screen.getByLabelText('Colour')).toBeInTheDocument()
  expect(screen.queryByLabelText('Surface')).toBeNull()
  r.unmount()
})

it('a camera shows only the common fields: Name, Position, Rotation, Visible, Duplicate and Delete', () => {
  S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'c' }))
  useEditorStore.getState().select('c')
  render(<SelectedSettings />)
  expect(screen.getByLabelText('Name')).toHaveValue('Camera 1')
  for (const axis of ['X', 'Y', 'Z']) {
    expect(screen.getByLabelText(`Position ${axis}`)).toBeInTheDocument()
    expect(screen.getByLabelText(`Rotation ${axis}`)).toBeInTheDocument()
    expect(screen.queryByLabelText(`Scale ${axis}`)).toBeNull()
  }
  expect(screen.getByLabelText('Position Y')).toHaveValue('1.6')
  expect(screen.getByLabelText('Visible')).toBeChecked()
  expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  for (const label of ['Colour', 'Cast shadow', 'Receive shadow', 'Size']) expect(screen.queryByLabelText(label)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Drop to floor' })).toBeNull()
  expect(screen.queryByText('Output (lumens)')).toBeNull()
})

it('with four cameras, a camera’s Duplicate is disabled with the reason shown; a prop’s is not', () => {
  for (let i = 0; i < 4; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` }))
  useEditorStore.getState().select('c0')
  const { unmount } = render(<SelectedSettings />)
  expect(screen.getByRole('button', { name: 'Duplicate' })).toBeDisabled()
  expect(screen.getByText('At most 4 cameras')).toBeVisible()
  unmount()
  useEditorStore.getState().select('p')
  render(<SelectedSettings />)
  expect(screen.getByRole('button', { name: 'Duplicate' })).toBeEnabled()
})

describe('a wall', () => {
  beforeEach(() => {
    const w = { ...createWall({ x: 0, z: 0 }, { x: 3, z: 4 }, 'Wall 1')!, id: 'w' }
    S().apply((d) => addNode(d, w))
    S().load(S().doc)
    useEditorStore.getState().select('w')
  })
  const wall = () => S().doc.nodes.w as WallNode

  it('shows its length read-only, and its height, thickness and colour; no position, rotation or scale', () => {
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Length')).toHaveTextContent('5.00 m')
    expect(screen.getByLabelText('Height')).toHaveValue('2.5')
    expect(screen.getByLabelText('Thickness')).toHaveValue('0.1')
    expect(screen.getByLabelText('Colour')).toBeInTheDocument()
    expect(screen.queryByLabelText('Position X')).toBeNull()
    expect(screen.queryByLabelText('Rotation Y')).toBeNull()
    expect(screen.queryByLabelText('Scale X')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Drop to floor' })).toBeNull()
  })

  it('editing its height or thickness is one undoable edit each; out of range is refused', async () => {
    render(<SelectedSettings />)
    await commit('Height', '3')
    expect(wall().height).toBe(3)
    await commit('Thickness', '0.25')
    expect(wall().thickness).toBe(0.25)
    S().undo()
    expect(wall().thickness).toBe(0.1)
    expect(wall().height).toBe(3)
    await commit('Height', '0')
    expect(wall().height).toBe(3)
    expect(screen.getByLabelText('Height')).toHaveValue('3')
  })

  it('the length follows its ends', async () => {
    render(<SelectedSettings />)
    await act(async () => S().apply((d) => updateNode(d, null, 'w', { end: { x: 0, z: 2 } })))
    expect(screen.getByLabelText('Length')).toHaveTextContent('2.00 m')
  })
})

describe('position as slider and number, within the scene bounds (M3 Task 5b)', () => {
  const room = () => {
    S().load(createEmptyScene('t', 0, { width: 6, depth: 4, height: 3 }))
    S().apply((d) => addNode(d, prop))
    S().load(S().doc)
    useEditorStore.getState().select('p')
  }
  const pos = () => (S().doc.nodes.p as PlacedNode).transform.position

  it('gives X, Y and Z each a labelled slider over the bounds, in steps of 1 cm, under a "Position (m)" heading', () => {
    room()
    render(<SelectedSettings />)
    expect(screen.getByText('Position (m)')).toBeInTheDocument()
    for (const [axis, min, max] of [['X', -3, 3], ['Y', 0, 3], ['Z', -2, 2]] as const) {
      const slider = screen.getByLabelText(`${axis} position slider`)
      expect(slider).toHaveAttribute('type', 'range')
      expect(slider).toHaveAttribute('min', String(min))
      expect(slider).toHaveAttribute('max', String(max))
      expect(slider).toHaveAttribute('step', '0.01')
      expect(screen.getByLabelText(`Position ${axis}`)).toHaveAttribute('inputmode', 'decimal')
      expect(screen.getByText(axis, { selector: '[data-slot="axis-label"]' })).toBeInTheDocument()
    }
  })

  it('a slider drag previews live and is one undo step', () => {
    room()
    render(<SelectedSettings />)
    const slider = screen.getByLabelText('X position slider')
    act(() => {
      for (const v of ['0.5', '1.25', '2.5']) fireEvent.input(slider, { target: { value: v } })
    })
    expect(pos().x).toBe(2.5)
    act(() => void fireEvent.change(slider, { target: { value: '2.5' } }))
    expect(screen.getByLabelText('Position X')).toHaveValue('2.5')
    S().undo()
    expect(pos().x).toBe(0)
    expect(S().canUndo).toBe(false)
  })

  it('clamps a typed value outside the bounds to them', async () => {
    room()
    render(<SelectedSettings />)
    await commit('Position Y', '50')
    expect(pos().y).toBe(3)
    expect(screen.getByLabelText('Position Y')).toHaveValue('3')
    await commit('Position X', '-7')
    expect(pos().x).toBe(-3)
    // A typed value inside is kept exactly (not snapped to the slider step).
    await commit('Position Z', '1.234')
    expect(pos().z).toBe(1.234)
  })

  it('re-renders for its own node and the bounds, not for an edit of another node (review M7)', () => {
    room()
    S().apply((d) => addNode(d, { ...createProp('box', 'Other'), id: 'o' }))
    let commits = 0
    render(
      <Profiler id="inspector" onRender={() => void commits++}>
        <SelectedSettings />
      </Profiler>,
    )
    const before = commits
    act(() => S().apply((d) => updateNode(d, null, 'o', { name: 'Renamed' })))
    act(() => S().apply((d) => setTransform(d, null, 'o', { ...(d.nodes.o as PlacedNode).transform, position: { x: 1, y: 0.5, z: 1 } })))
    expect(commits).toBe(before)
    act(() => S().apply((d) => setTransform(d, null, 'p', { ...(d.nodes.p as PlacedNode).transform, position: { x: 1, y: 0.5, z: 1 } })))
    expect(commits).toBeGreaterThan(before)
  })

  it('follows the bounds: the range changes when they do', () => {
    room()
    render(<SelectedSettings />)
    act(() => S().load({ ...S().doc, bounds: { width: 12, depth: 4, height: 3 } }))
    expect(screen.getByLabelText('X position slider')).toHaveAttribute('max', '6')
  })

  it('a sun keeps plain number fields: it is not held by the bounds', async () => {
    const sun = { ...createLight('sun', 'Sun'), id: 'sun' }
    S().apply((d) => addNode(d, sun))
    useEditorStore.getState().select('sun')
    render(<SelectedSettings />)
    expect(screen.queryByLabelText('X position slider')).toBeNull()
    await commit('Position X', '40')
    expect((S().doc.nodes.sun as PlacedNode).transform.position.x).toBe(40)
  })

  it('lights and cameras get the sliders too', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key'), id: 'l' }))
    useEditorStore.getState().select('l')
    const { unmount } = render(<SelectedSettings />)
    expect(screen.getByLabelText('Y position slider')).toBeInTheDocument()
    unmount()
    S().apply((d) => addNode(d, { ...createCamera('Cam'), id: 'c' }))
    useEditorStore.getState().select('c')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Z position slider')).toBeInTheDocument()
  })

  it("a wall's height slider runs up to the bounds' height", () => {
    room()
    const w = { ...createWall({ x: 0, z: 0 }, { x: 2, z: 0 }, 'Wall 1')!, id: 'w' }
    S().apply((d) => addNode(d, w))
    useEditorStore.getState().select('w')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Height slider')).toHaveAttribute('max', '3')
    expect(screen.getByLabelText('Height')).toHaveValue('2.5')
  })

  it("a wall height typed above the bounds' height is held to it (review M4)", async () => {
    room()
    S().apply((d) => addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 2, z: 0 }, 'Wall 1')!, id: 'w' }))
    useEditorStore.getState().select('w')
    render(<SelectedSettings />)
    await commit('Height', '8')
    expect((S().doc.nodes.w as WallNode).height).toBe(3)
  })
})

describe('a bounce board (M3 Task 5c)', () => {
  const board = () => S().doc.nodes.b as BoardNode
  beforeEach(() => {
    S().apply((d) => addNode(d, { ...createBoard('Bounce board 1'), id: 'b' }))
    S().load(S().doc)
    useEditorStore.getState().select('b')
  })

  it('shows its size (in feet) and surface as choices, its position and rotation, and no scale', () => {
    render(<SelectedSettings />)
    const size = screen.getByRole('group', { name: 'Size' })
    expect(Array.from(size.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['4×4 ft', '8×8 ft', '12×12 ft'])
    const surface = screen.getByRole('group', { name: 'Surface' })
    expect(Array.from(surface.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['White poly', 'Silver', 'Gold', 'Black (flag)'])
    expect(screen.getByRole('button', { name: 'White poly' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Position X')).toBeInTheDocument()
    expect(screen.getByLabelText('Rotation Y')).toBeInTheDocument()
    expect(screen.queryByLabelText('Scale X')).toBeNull()
    for (const b of [...size.querySelectorAll('button'), ...surface.querySelectorAll('button')]) expect(b.className).toMatch(/\bh-11\b|\bmin-h-11\b|\bsize-11\b/)
  })

  it('choosing a size or a surface is one undo step each', () => {
    render(<SelectedSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Gold' }))
    expect(board().surface).toBe('gold')
    fireEvent.click(screen.getByRole('button', { name: '8×8 ft' }))
    expect(board().size).toBe('8x8')
    S().undo()
    expect(board()).toMatchObject({ size: '4x4', surface: 'gold' })
    S().undo()
    expect(board().surface).toBe('white')
    expect(S().canUndo).toBe(false)
  })

  it('a free board offers Aim; an aimed one shows its target, and a typed target is one undo step that turns it', async () => {
    render(<SelectedSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Aim' }))
    expect(board().target).toEqual({ x: 0, y: 1.3, z: -3 })
    await commit('Target X', '3')
    expect(board().target).toEqual({ x: 3, y: 1.3, z: -3 })
    S().undo()
    expect(board().target).toEqual({ x: 0, y: 1.3, z: -3 })
  })
})

describe('a diffusion frame (M3 Task 5c-2)', () => {
  const frame = () => S().doc.nodes.f as FrameNode
  beforeEach(() => {
    S().apply((d) => addNode(d, { ...createFrame('Diffusion frame 1'), id: 'f' }))
    S().load(S().doc)
    useEditorStore.getState().select('f')
  })

  it('shows its size and material (with what it lets through), no scale; choosing a material is one undo step', () => {
    render(<SelectedSettings />)
    const material = screen.getByRole('group', { name: 'Material' })
    expect(Array.from(material.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['¼ grid', '½ grid', 'Full grid'])
    expect(screen.getByRole('button', { name: 'Full grid' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Lets through 50% of the light, spread as a soft source the frame’s size')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Size' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Scale X')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '¼ grid' }))
    expect(frame().material).toBe('quarter')
    expect(screen.getByText('Lets through 80% of the light, spread as a soft source the frame’s size')).toBeInTheDocument()
    S().undo()
    expect(frame().material).toBe('full')
  })
})

describe('aiming a light or a camera from its drawer (final review M3)', () => {
  const targetOf = (id: string) => (S().doc.nodes[id] as { target: unknown }).target

  it('a free spot and a free camera offer Aim; once aimed, a typed target is one undo step', async () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Spot 1'), id: 'l' }))
    S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'c' }))
    S().load(S().doc)
    for (const id of ['l', 'c']) {
      useEditorStore.getState().select(id)
      const { unmount } = render(<SelectedSettings />)
      expect(targetOf(id)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Aim' }))
      expect(targetOf(id)).not.toBeNull()
      await commit('Target X', '2.5')
      expect(targetOf(id)).toMatchObject({ x: 2.5 })
      S().undo()
      expect(targetOf(id)).not.toMatchObject({ x: 2.5 })
      unmount()
    }
  })

  it('a sun has no target fields (it is aimed by where it stands)', () => {
    S().apply((d) => addNode(d, { ...createLight('sun', 'Sun'), id: 's' }))
    S().load(S().doc)
    useEditorStore.getState().select('s')
    render(<SelectedSettings />)
    expect(screen.queryByRole('button', { name: 'Aim' })).toBeNull()
    expect(screen.queryByLabelText('Target X')).toBeNull()
  })
})

describe('an aimed light in the drawer (aim-lock design, rules 4, 5 and 10)', () => {
  const REASON = 'Aimed at its target: drag its target dot in the Plan, or Release aim'
  function aimedLight() {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key'), id: 'l' }))
    S().apply((d) => setTarget(d, null, 'l', { x: 0, y: 0.75, z: 0 }))
    S().load(S().doc)
    useEditorStore.getState().select('l')
  }
  it('its Rotation fields are read-only, with the reason under them; a free light’s are not', () => {
    aimedLight()
    render(<SelectedSettings />)
    for (const a of ['X', 'Y', 'Z']) expect(screen.getByLabelText(`Rotation ${a}`)).toBeDisabled()
    expect(screen.getByText(REASON)).toBeInTheDocument()
  })
  it('a free light’s Rotation fields can be edited and show no reason', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key'), id: 'l' }))
    useEditorStore.getState().select('l')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Rotation Y')).toBeEnabled()
    expect(screen.queryByText(REASON)).toBeNull()
  })
  it('names what it is aimed at: the object whose box holds the target, else a point', () => {
    aimedLight()
    S().apply((d) => addNode(d, { ...createProp('box', 'Table 1'), id: 't' }))
    obstacles.boxes = [{ id: 't', kind: 'prop', min: { x: -0.5, y: 0, z: -0.5 }, max: { x: 0.5, y: 0.75, z: 0.5 } }]
    const { unmount } = render(<SelectedSettings />)
    expect(screen.getByText('Aimed at Table 1')).toBeInTheDocument()
    unmount()
    obstacles.boxes = []
    render(<SelectedSettings />)
    expect(screen.getByText('Aimed at a point')).toBeInTheDocument()
  })
  it('Release aim in the drawer frees it in one undo step, keeping its rotation', async () => {
    aimedLight()
    const rotation = (S().doc.nodes.l as PlacedNode).transform.rotation
    render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name: 'Release aim' }))
    const n = S().doc.nodes.l as PlacedNode
    expect(n.kind === 'light' && n.target).toBeNull()
    expect(n.transform.rotation).toEqual(rotation)
    expect(screen.getByRole('button', { name: 'Aim' })).toBeInTheDocument()
    S().undo()
    expect(S().doc.nodes.l).toMatchObject({ target: { x: 0, y: 0.75, z: 0 } })
  })
})

describe('the fields say when they did not take what was typed (UX review m10)', () => {
  const note = (field: string) => screen.getByRole('status', { name: `${field} note` })
  it('999 in Position X is kept inside the set, and says so', async () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    await commit('Position X', '999')
    const x = (screen.getByLabelText('Position X') as HTMLInputElement).value
    expect(Number(x)).toBeLessThan(999)
    expect(note('Position X')).toHaveTextContent(`Kept inside the set: ${x} m`)
  })

  it('0 in a size is refused, and says why', async () => {
    useEditorStore.getState().select('p')
    render(<SelectedSettings />)
    const before = (screen.getByLabelText('Width') as HTMLInputElement).value
    await commit('Width', '0')
    expect(screen.getByLabelText('Width')).toHaveValue(before)
    expect(note('Width')).toHaveTextContent(`A size must be more than 0 m · kept ${before} m`)
  })

  it('a camera field out of its range names the range', async () => {
    S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'c' }))
    useEditorStore.getState().select('c')
    render(<SelectedSettings />)
    await commit('Sensor width', '0')
    expect(note('Sensor width')).toHaveTextContent('Takes 4 to 70 mm · kept 36 mm')
    await commit('Sensor height', '99')
    expect(note('Sensor height')).toHaveTextContent(/^Takes 4 to 70 mm · kept [\d.]+ mm$/)
  })

  it('a wall’s Thickness note names its unit, which only its row title shows (old minor F2)', async () => {
    S().apply((d) => addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 3, z: 4 }, 'Wall 1')!, id: 'w' }))
    useEditorStore.getState().select('w')
    render(<SelectedSettings />)
    await commit('Thickness', '5')
    expect(note('Thickness')).toHaveTextContent('Takes 0.02 to 1 m · kept 0.1 m')
  })
})

it('an aimed light’s disabled Rotation fields are described by the reason shown under them (old minor E2)', () => {
  S().apply((d) => {
    addNode(d, { ...createLight('spot', 'Key'), id: 'l' })
    setTarget(d, null, 'l', { x: 0, y: 0, z: 0 })
  })
  useEditorStore.setState({ selectedId: 'l' })
  render(<SelectedSettings />)
  for (const axis of ['X', 'Y', 'Z']) {
    const field = screen.getByLabelText(`Rotation ${axis}`)
    expect(field).toBeDisabled()
    expect(field).toHaveAccessibleDescription(AIMED_ROTATE_REASON)
  }
})

it('a field note stays with its object: selecting another with the same value shows none (old minors E8 review)', async () => {
  S().apply((d) => {
    addNode(d, { ...createProp('box', 'A'), id: 'a' })
    addNode(d, { ...createProp('box', 'B'), id: 'b' })
  })
  useEditorStore.setState({ selectedId: 'a' })
  render(<SelectedSettings />)
  const field = screen.getByLabelText('Rotation X') as HTMLInputElement
  await userEvent.clear(field)
  await userEvent.type(field, 'abc')
  await userEvent.tab()
  expect(screen.getByRole('status', { name: 'Rotation X note' })).toBeInTheDocument()
  act(() => useEditorStore.setState({ selectedId: 'b' }))
  expect(screen.queryByRole('status', { name: 'Rotation X note' })).toBeNull()
})
