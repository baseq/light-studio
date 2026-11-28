// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import { addNode } from '../../core/scene/edit'
import { createCamera, createEmptyScene, createLight, createProp } from '../../core/schema/factory'
import { planToScreen } from '../../core/view/plan'
import { registerObject } from '../../engine/objectRegistry'
import { notePlanFrame, setPlanDragging } from '../../engine/plan/planScene'
import { setLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { PlanOverlay } from './PlanOverlay'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const RECT = { x: 0, y: 0, width: 800, height: 600 }
const VIEW = { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }

const unregister: (() => void)[] = []
/** A node's object where SceneNodes would register it, at a world position and yaw. */
function place(id: string, p: [number, number, number], yaw = 0, child?: THREE.Object3D) {
  const g = new THREE.Group()
  g.position.set(...p)
  g.rotation.y = yaw
  if (child) g.add(child)
  g.updateMatrixWorld(true)
  unregister.push(registerObject(id, g))
  return g
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, editorProjection: 'plan', planView: VIEW })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  setLiveViews({ device: { editor: RECT, camera: null, gate: null, legend: null, arrangement: 'single' }, css: { editor: RECT, camera: null, gate: null, legend: null }, arrangement: 'single', pixelRatio: 1 })
})

afterEach(() => {
  for (const u of unregister.splice(0)) u()
  setLiveViews(null)
  setPlanDragging(null)
})

/** The points of an SVG path's commands (M, L and the end point of A), in order. */
function pathPoints(d: string): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (const m of d.matchAll(/([MLA])([^MLAZ]*)/g)) {
    const n = m[2]!.trim().split(/[\s,]+/).map(Number)
    out.push(m[1] === 'A' ? { x: n[5]!, y: n[6]! } : { x: n[0]!, y: n[1]! })
  }
  return out
}

const angleDeg = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const u = Math.atan2(a.y - o.y, a.x - o.x)
  const w = Math.atan2(b.y - o.y, b.x - o.x)
  let d = Math.abs(u - w)
  if (d > Math.PI) d = 2 * Math.PI - d
  return (d * 180) / Math.PI
}

describe('PlanOverlay', () => {
  it('draws a camera with 50 mm on full frame with a field-of-view wedge of 39.6°, at the camera, along its heading, with a focus arc', () => {
    S().apply((d) => addNode(d, { ...createCamera('Cam A'), id: 'c', focalLength: 50, focusDistance: 3 }))
    // Turned to face east (-pi/2).
    place('c', [1, 1.5, 2], -Math.PI / 2)
    render(<PlanOverlay />)
    const wedge = screen.getByTestId('fov-wedge-c')
    const [apex, left, end] = pathPoints(wedge.getAttribute('d')!)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
    expect(apex!.x).toBeCloseTo(at.x, 6)
    expect(apex!.y).toBeCloseTo(at.y, 6)
    expect(angleDeg(apex!, left!, end!)).toBeCloseTo(39.6, 1)
    expect(angleDeg(apex!, left!, end!)).toBeCloseTo((2 * Math.atan(18 / 50) * 180) / Math.PI, 6)
    // The wedge opens east (+x on the screen) and reaches the focus distance (3 m = 300 px).
    expect((left!.x + end!.x) / 2).toBeGreaterThan(apex!.x)
    expect(Math.hypot(left!.x - apex!.x, left!.y - apex!.y)).toBeCloseTo(300, 6)
    const arc = screen.getByTestId('focus-arc-c')
    const [a0, a1] = pathPoints(arc.getAttribute('d')!)
    expect(Math.hypot(a0!.x - apex!.x, a0!.y - apex!.y)).toBeCloseTo(300, 6)
    expect(Math.hypot(a1!.x - apex!.x, a1!.y - apex!.y)).toBeCloseTo(300, 6)
    expect(screen.getByText('Cam A')).toBeInTheDocument()
  })

  it('draws a light’s symbol with its name label', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key light'), id: 'l' }))
    place('l', [-2, 2, 0.5])
    render(<PlanOverlay />)
    expect(screen.getByText('Key light')).toBeInTheDocument()
    const symbol = screen.getByTestId('light-l')
    const at = planToScreen(VIEW, RECT, { x: -2, z: 0.5 })
    expect(symbol.getAttribute('transform')).toBe(`translate(${at.x} ${at.y})`)
  })

  it('draws nothing in 3D', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key light'), id: 'l' }))
    place('l', [0, 2, 0])
    useEditorStore.setState({ editorProjection: 'perspective' })
    render(<PlanOverlay />)
    expect(screen.queryByText('Key light')).toBeNull()
  })

  it('a scale bar of 1, 2 or 5 x 10^n metres, labelled', () => {
    render(<PlanOverlay />)
    // 0.01 m per px, at most 150 px: 1 m drawn 100 px long.
    const bar = screen.getByTestId('scale-bar')
    expect(bar.getAttribute('data-px')).toBe('100')
    expect(screen.getByText('1 m')).toBeInTheDocument()
  })

  it('the selected object gets its outline and a rotate handle 40 px outside its bounds along its heading; dragging the handle east turns it to -90° in one undo step', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'b' }))
    S().load(S().doc)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
    const g = place('b', [1, 0.5, 2], 0, mesh)
    act(() => E().select('b'))
    render(<PlanOverlay />)
    expect(screen.getByTestId('selection-b')).toBeInTheDocument()
    const handle = screen.getByRole('slider', { name: 'Turn Box 1' })
    // North of the box (its local -Z), 0.5 m (50 px) to its edge and 40 px beyond.
    const centre = planToScreen(VIEW, RECT, { x: 1, z: 2 })
    expect(Number(handle.getAttribute('data-x'))).toBeCloseTo(centre.x, 6)
    expect(Number(handle.getAttribute('data-y'))).toBeCloseTo(centre.y - 50 - 40, 6)
    useEditorStore.setState({ snapEnabled: false })
    fireEvent.pointerDown(handle, { pointerId: 5, clientX: centre.x, clientY: centre.y - 90, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 5, clientX: centre.x + 60, clientY: centre.y - 60 })
    fireEvent.pointerMove(handle, { pointerId: 5, clientX: centre.x + 90, clientY: centre.y })
    fireEvent.pointerUp(handle, { pointerId: 5, clientX: centre.x + 90, clientY: centre.y })
    const q = S().doc.nodes.b!.transform.rotation
    const want = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)
    expect(q.x).toBeCloseTo(want.x, 9)
    expect(q.y).toBeCloseTo(want.y, 9)
    expect(q.z).toBeCloseTo(want.z, 9)
    expect(q.w).toBeCloseTo(want.w, 9)
    expect(g.quaternion.y).toBeCloseTo(want.y, 9)
    S().undo()
    expect(S().doc.nodes.b!.transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 })
    expect(S().canUndo).toBe(false)
  })

  it('an object seen edge-on (a standing plane) is drawn as a line between its ends', () => {
    S().apply((d) => addNode(d, { ...createProp('plane', 'Flag'), id: 'f' }))
    // A 1 m plane standing at (0, 0.5, -2), facing +Z: from above, a line from x -0.5 to 0.5 at z -2.
    place('f', [0, 0.5, -2], 0, new THREE.Mesh(new THREE.PlaneGeometry(1, 1)))
    render(<PlanOverlay />)
    const line = screen.getByTestId('edge-on-f')
    const xs = [Number(line.getAttribute('x1')), Number(line.getAttribute('x2'))].sort((a, b) => a - b)
    expect(xs[0]).toBeCloseTo(planToScreen(VIEW, RECT, { x: -0.5, z: -2 }).x, 6)
    expect(xs[1]).toBeCloseTo(planToScreen(VIEW, RECT, { x: 0.5, z: -2 }).x, 6)
    expect(Number(line.getAttribute('y1'))).toBeCloseTo(planToScreen(VIEW, RECT, { x: 0, z: -2 }).y, 6)
  })

  it('while an object is dragged, shows its distance to the nearest other object’s bounds', () => {
    S().apply((d) => {
      addNode(d, { ...createProp('box', 'A'), id: 'a' })
      addNode(d, { ...createProp('box', 'B'), id: 'b' })
      addNode(d, { ...createProp('box', 'C'), id: 'c' })
    })
    place('a', [0, 0.5, 0], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    place('b', [3, 0.5, 0], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    place('c', [0, 0.5, 5], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    render(<PlanOverlay />)
    expect(screen.queryByTestId('drag-distance')).toBeNull()
    act(() => {
      setPlanDragging('a')
      notePlanFrame()
    })
    // A spans -0.5..0.5, B 2.5..3.5: 2 m apart (C is 4 m away).
    expect(screen.getByTestId('drag-distance')).toHaveTextContent('2.00 m')
  })
})
