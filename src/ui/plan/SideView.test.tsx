// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { PLAN_INK } from './planInk'
import * as THREE from 'three'
import { forwardOf } from '../../core/scene/aim'
import { addNode, setTarget } from '../../core/scene/edit'
import { createBoard, createCamera, createFrame, createEmptyScene, createLight } from '../../core/schema/factory'
import { registerObject } from '../../engine/objectRegistry'
import { endTargetPreview, notePlanFrame, setPlanDragging } from '../../engine/plan/planScene'
import { setLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { notePlanFitted, requestPlanFit } from '../../engine/plan/PlanCamera'
import { SideView } from './SideView'
import type { PlacedNode } from '../../core/schema/types'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const RECT = { x: 0, y: 0, width: 1000, height: 700 }

const unregister: (() => void)[] = []

/** A spot 'n' at (0, 2.4, 0) aimed at (2.9, 1.6, 0), its object placed as SceneNodes would, selected, in the plan. */
function rig(kind: 'light' | 'camera' | 'board' | 'frame' = 'light', target: { x: number; y: number; z: number } | null = { x: 2.9, y: 1.6, z: 0 }, at = { x: 0, y: 2.4, z: 0 }) {
  S().apply((d) => {
    const base = kind === 'light' ? createLight('spot', 'Key') : kind === 'board' ? createBoard('Bounce board 1') : kind === 'frame' ? createFrame('Diffusion frame 1') : createCamera('Cam')
    addNode(d, { ...base, id: 'n', transform: { position: at, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
    if (target) setTarget(d, null, 'n', target)
  })
  S().load(S().doc)
  const t = (S().doc.nodes.n as PlacedNode).transform
  const g = new THREE.Group()
  g.position.set(t.position.x, t.position.y, t.position.z)
  g.quaternion.set(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w)
  g.updateMatrixWorld(true)
  unregister.push(registerObject('n', g))
  act(() => E().select('n'))
  return g
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, editorProjection: 'plan', snapEnabled: false })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  setLiveViews({ device: { editor: RECT, camera: null, gate: null, legend: null, arrangement: 'single' }, css: { editor: RECT, camera: null, gate: null, legend: null }, arrangement: 'single', pixelRatio: 1 })
})

afterEach(() => {
  for (const u of unregister.splice(0)) u()
  setLiveViews(null)
  endTargetPreview(false)
})

describe('SideView', () => {
  it('shows, for a selected aimed light in the plan, its height, its target’s height and the tilt', () => {
    rig()
    render(<SideView />)
    const view = screen.getByRole('group', { name: 'Side view' })
    expect(view).toHaveTextContent('2.40 m')
    expect(view).toHaveTextContent('1.60 m')
    // atan(0.8 / 2.9) = 15.4 degrees.
    expect(screen.getByTestId('side-tilt')).toHaveTextContent('tilt 15° down')
  })

  it('is 36% of the editor view wide, at its bottom right', () => {
    rig()
    render(<SideView />)
    const box = screen.getByRole('group', { name: 'Side view' })
    expect(Number(box.getAttribute('data-width'))).toBeCloseTo(360, 6)
    expect(Number(box.getAttribute('data-right'))).toBeLessThanOrEqual(RECT.width)
    expect(Number(box.getAttribute('data-right'))).toBeGreaterThan(RECT.width - 100)
    expect(Number(box.getAttribute('data-bottom'))).toBeGreaterThan(RECT.height - 160)
  })

  it('is edged in the panel-edge ink, so it stands apart from the plan on either paper (p5 review I2)', () => {
    rig()
    render(<SideView />)
    expect(screen.getByRole('group', { name: 'Side view' }).style.borderColor).toBe(PLAN_INK.panelEdge)
  })

  it('is not shown for a free light, with nothing selected, or in 3D', () => {
    rig('light', null)
    const { rerender } = render(<SideView />)
    expect(screen.queryByRole('group', { name: 'Side view' })).toBeNull()
    act(() => {
      S().apply((d) => setTarget(d, null, 'n', { x: 1, y: 1, z: 1 }))
    })
    rerender(<SideView />)
    expect(screen.getByRole('group', { name: 'Side view' })).toBeInTheDocument()
    act(() => E().setEditorProjection('perspective'))
    expect(screen.queryByRole('group', { name: 'Side view' })).toBeNull()
    act(() => E().setEditorProjection('plan'))
    act(() => E().select(null))
    expect(screen.queryByRole('group', { name: 'Side view' })).toBeNull()
  })

  it('shows a camera too', () => {
    rig('camera')
    render(<SideView />)
    expect(screen.getByRole('group', { name: 'Side view' })).toHaveTextContent('2.40 m')
  })

  it('dragging the light up sets its height and keeps it aimed, in one undo step; the tilt follows', () => {
    const g = rig()
    render(<SideView />)
    const handle = screen.getByRole('slider', { name: 'Height of Key' })
    const pxPerMetre = Number(screen.getByRole('group', { name: 'Side view' }).getAttribute('data-scale'))
    const y0 = Number(handle.getAttribute('data-y'))
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 100, clientY: y0, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 100, clientY: y0 - 0.5 * pxPerMetre })
    act(() => notePlanFrame())
    // Live: the object rose and turned before anything is committed.
    expect(g.position.y).toBeCloseTo(2.9, 9)
    expect((S().doc.nodes.n as PlacedNode).transform.position.y).toBe(2.4)
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 100, clientY: y0 - 0.5 * pxPerMetre })
    const n = S().doc.nodes.n as PlacedNode
    expect(n.transform.position.y).toBeCloseTo(2.9, 9)
    expect(n.kind === 'light' && n.target).toEqual({ x: 2.9, y: 1.6, z: 0 })
    const f = forwardOf(n.transform.rotation)
    const len = Math.hypot(2.9, 1.3)
    expect(f.x).toBeCloseTo(2.9 / len, 9)
    expect(f.y).toBeCloseTo(-1.3 / len, 9)
    act(() => notePlanFrame())
    // atan(1.3 / 2.9) = 24.1 degrees.
    expect(screen.getByTestId('side-tilt')).toHaveTextContent('tilt 24° down')
    S().undo()
    expect((S().doc.nodes.n as PlacedNode).transform.position.y).toBe(2.4)
    expect(S().canUndo).toBe(false)
  })

  it('Fine (the toggle, or Shift) raises it a tenth; Snap (or Ctrl or Cmd) in steps from its start; the readout shows the change along Y, cleared at the end; one undo step', () => {
    const g = rig()
    // A light at 1.23 m.
    g.position.y = 1.23
    g.updateMatrixWorld(true)
    render(<SideView />)
    act(() => notePlanFrame())
    const handle = screen.getByRole('slider', { name: 'Height of Key' })
    const pxPerMetre = Number(screen.getByRole('group', { name: 'Side view' }).getAttribute('data-scale'))
    const y0 = Number(handle.getAttribute('data-y'))
    act(() => E().setFineEnabled(true))
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 100, clientY: y0, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 100, clientY: y0 - 1 * pxPerMetre })
    expect(g.position.y).toBeCloseTo(1.33, 9)
    expect(E().dragReadout).toEqual({ text: '+10 cm along Y · Fine', at: { x: 100, y: y0 - 1 * pxPerMetre } })
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 100, clientY: y0 - 1 * pxPerMetre })
    expect(E().dragReadout).toBeNull()
    expect((S().doc.nodes.n as PlacedNode).transform.position.y).toBeCloseTo(1.33, 9)
    S().undo()
    expect((S().doc.nodes.n as PlacedNode).transform.position.y).toBe(2.4)
    // Fine off; Shift is Fine, Ctrl and Cmd are Snap (from where the drag started: 1.33 is a start like any other).
    act(() => E().setFineEnabled(false))
    act(() => notePlanFrame())
    const y1 = Number(handle.getAttribute('data-y'))
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: 100, clientY: y1, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 100, clientY: y1 - 0.5 * pxPerMetre, shiftKey: true })
    expect(g.position.y).toBeCloseTo(1.38, 9)
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 100, clientY: y1 - 0.87 * pxPerMetre, ctrlKey: true })
    // 0.05 then 0.37 at full speed: 0.42, in whole 0.1 steps from 1.33: 1.73.
    expect(g.position.y).toBeCloseTo(1.73, 9)
    expect(E().dragReadout?.text).toBe('+40 cm along Y · Snap')
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 100, clientY: y1 - 0.87 * pxPerMetre, metaKey: true })
    expect(g.position.y).toBeCloseTo(1.73, 9)
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: 100, clientY: y1 - 0.87 * pxPerMetre })
    expect(E().dragReadout).toBeNull()
  })

  it('a height handle taken away mid-drag leaves no readout', () => {
    rig()
    const view = render(<SideView />)
    const handle = screen.getByRole('slider', { name: 'Height of Key' })
    const y0 = Number(handle.getAttribute('data-y'))
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 100, clientY: y0, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 100, clientY: y0 - 30 })
    expect(E().dragReadout).not.toBeNull()
    view.unmount()
    expect(E().dragReadout).toBeNull()
  })

  it('dragging the light far up holds it at the top of the scene bounds (M3 Task 5b), not 10 m', () => {
    const g = rig()
    S().load({ ...S().doc, bounds: { width: 20, depth: 20, height: 3 } })
    render(<SideView />)
    const handle = screen.getByRole('slider', { name: 'Height of Key' })
    expect(handle).toHaveAttribute('aria-valuemax', '3')
    const y0 = Number(handle.getAttribute('data-y'))
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 100, clientY: y0, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 100, clientY: y0 - 5000 })
    expect(g.position.y).toBeCloseTo(3, 9)
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 100, clientY: y0 - 5000 })
    expect((S().doc.nodes.n as PlacedNode).transform.position.y).toBe(3)
  })

  it('dragging the target down sets its height (one undo step), held at the floor', () => {
    rig()
    render(<SideView />)
    const handle = screen.getByRole('slider', { name: 'Height of Key’s target' })
    const y0 = Number(handle.getAttribute('data-y'))
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: 300, clientY: y0, isPrimary: true })
    // Far below the floor: held at 0.
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 300, clientY: y0 + 5000 })
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: 300, clientY: y0 + 5000 })
    const n = S().doc.nodes.n as PlacedNode
    expect(n.kind === 'light' && n.target).toEqual({ x: 2.9, y: 0, z: 0 })
    S().undo()
    expect(S().doc.nodes.n).toMatchObject({ target: { x: 2.9, y: 1.6, z: 0 } })
    expect(S().canUndo).toBe(false)
  })

  it('a drag that ends where it began adds no undo step', () => {
    rig()
    render(<SideView />)
    const handle = screen.getByRole('slider', { name: 'Height of Key' })
    const y0 = Number(handle.getAttribute('data-y'))
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 100, clientY: y0, isPrimary: true })
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 100, clientY: y0 })
    expect(S().canUndo).toBe(false)
  })
})

describe('SideView: fix round 1 (review M-3, M-4)', () => {
  it('lets presses on its background through to the plan: only its handles and text take them', () => {
    rig()
    render(<SideView />)
    const box = screen.getByRole('group', { name: 'Side view' })
    expect(box.className).toContain('pointer-events-none')
    expect(box.className).not.toContain('pointer-events-auto')
    for (const h of screen.getAllByRole('slider')) expect(h.getAttribute('class')).toContain('pointer-events-auto')
    expect(screen.getByTestId('side-tilt').getAttribute('class')).toContain('pointer-events-auto')
  })

  it('moves to the bottom left when the selected light would be under it', () => {
    rig()
    // The light at the plan point under the side view's bottom right place: the plan's centre is moved so it lands there.
    const { unmount } = render(<SideView />)
    const right = Number(screen.getByRole('group', { name: 'Side view' }).getAttribute('data-left'))
    unmount()
    const view = useEditorStore.getState().planView
    // Put the light 100 px inside the right-hand place: pan the plan so (0, 0) is drawn at (right + 100, 560).
    useEditorStore.setState({ planView: { ...view, centre: { x: -(right + 100 - RECT.width / 2) * view.metresPerPixel, z: -(560 - RECT.height / 2) * view.metresPerPixel } } })
    render(<SideView />)
    expect(Number(screen.getByRole('group', { name: 'Side view' }).getAttribute('data-left'))).toBe(16)
  })

  it('a target straight below the light: both handles are fully reachable (44 px apart), heights and tilt still true', () => {
    rig('light', { x: 0, y: 0.5, z: 0 })
    render(<SideView />)
    const [a, b] = [screen.getByRole('slider', { name: 'Height of Key' }), screen.getByRole('slider', { name: 'Height of Key\u2019s target' })]
    expect(Math.abs(Number(a.getAttribute('data-x')) - Number(b.getAttribute('data-x')))).toBeGreaterThanOrEqual(44)
    const view = screen.getByRole('group', { name: 'Side view' })
    expect(view).toHaveTextContent('2.40 m')
    expect(view).toHaveTextContent('0.50 m')
    expect(screen.getByTestId('side-tilt')).toHaveTextContent('tilt 90° down')
  })
})

describe('SideView: bounce boards (M3 Task 5c)', () => {
  it('shows an aimed board as it shows a light: its height and its target’s as handles, and the tilt', () => {
    rig('board')
    render(<SideView />)
    expect(screen.getByRole('slider', { name: 'Height of Bounce board 1' })).toBeTruthy()
    expect(screen.getByRole('slider', { name: 'Height of Bounce board 1’s target' })).toBeTruthy()
    expect(screen.getByTestId('side-tilt').textContent).toMatch(/^tilt \d+° down$/)
  })
})

describe('SideView: diffusion frames (M3 Task 5c-2)', () => {
  it('shows an aimed frame’s height and its target’s as handles', () => {
    rig('frame')
    render(<SideView />)
    expect(screen.getByRole('slider', { name: 'Height of Diffusion frame 1' })).toBeTruthy()
    expect(screen.getByRole('slider', { name: 'Height of Diffusion frame 1’s target' })).toBeTruthy()
  })
})

// Side-view-clear design: the plan pans up once so the side view does not cover the selection.
describe('the plan keeps the selection clear of the side view', () => {
  // 1000 x 700 at 0.01 m/px about the origin: the side view is 360 x 180 at x 624..984 (right) or 16..376 (left), y 432..612.
  // A light at (2, 2.4, 1.5) draws at (700, 500), under the right corner; its target at (-4, 1, 1.5) at (100, 500), under the left one.
  const low = { x: 2, y: 2.4, z: 1.5 }
  const leftTarget = { x: -4, y: 1, z: 1.5 }
  it('pans up once, by the least that puts the light 22 px above the side view; the zoom is kept', () => {
    rig('light', leftTarget, low)
    notePlanFitted() // the plan has been framed for this scene
    render(<SideView />)
    expect(E().planView.centre.z).toBeCloseTo((500 - (432 - 22) + 1) * 0.01, 9)
    expect(E().planView.centre.x).toBe(0)
    expect(E().planView.metresPerPixel).toBe(0.01)
    expect(S().canUndo).toBe(false)
  })
  it('waits for a pending fit of the plan (switching to it with the light selected), then pans once (review I1)', () => {
    rig('light', leftTarget, low)
    requestPlanFit()
    const r = render(<SideView />)
    expect(E().planView.centre.z).toBe(0)
    // The fit's frame: the plan framed, a plan frame drawn; the side view redraws and pans from the fitted view.
    notePlanFitted()
    act(() => notePlanFrame())
    r.rerender(<SideView />)
    expect(E().planView.centre.z).toBeCloseTo((500 - (432 - 22) + 1) * 0.01, 9)
    act(() => notePlanFrame())
    expect(E().planView.centre.z).toBeCloseTo((500 - (432 - 22) + 1) * 0.01, 9)
  })
  it('does not pan when a corner is clear', () => {
    rig('light', { x: 1, y: 1, z: -2 }, low)
    notePlanFitted()
    render(<SideView />)
    expect(E().planView.centre.z).toBe(0)
  })
  it('does not pan while the light is being dragged on the plan, and does not undo a later pan', () => {
    setPlanDragging('n')
    try {
      rig('light', leftTarget, low)
      notePlanFitted()
      const r = render(<SideView />)
      expect(E().planView.centre.z).toBe(0)
      setPlanDragging(null)
      act(() => E().setPlanView({ centre: { x: 0, z: -0.5 }, metresPerPixel: 0.01 }))
      r.rerender(<SideView />)
      expect(E().planView.centre.z).toBe(-0.5)
    } finally {
      setPlanDragging(null)
    }
  })
  it('coming back to the plan with the same selection keeps the user’s own pan; selected anew, it pans again (owner decision 2026-12-16)', () => {
    rig('light', leftTarget, low)
    notePlanFitted()
    const cleared = (500 - (432 - 22) + 1) * 0.01
    render(<SideView />)
    expect(E().planView.centre.z).toBeCloseTo(cleared, 9)
    const own = { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }
    act(() => E().setPlanView(own))
    act(() => E().setEditorProjection('perspective'))
    act(() => E().setEditorProjection('plan'))
    expect(E().planView).toEqual(own)
    // Deselected while in 3D, then selected again: a new selection.
    const id = E().selectedId!
    act(() => E().setEditorProjection('perspective'))
    act(() => E().select(null))
    act(() => E().select(id))
    act(() => E().setEditorProjection('plan'))
    expect(E().planView.centre.z).toBeCloseTo(cleared, 9)
  })
  it('when the plan changed size and framed itself afresh, the selection is cleared again: the pan was lost with the old framing (review)', () => {
    const size = (small: boolean) =>
      act(() => setLiveViews({ device: { editor: RECT, camera: null, gate: null, legend: null, arrangement: 'inset', inset: small ? 'editor' : 'camera' }, css: { editor: RECT, camera: null, gate: null, legend: null }, arrangement: 'inset', inset: small ? 'editor' : 'camera', pixelRatio: 1 }))
    // What the plan's own frame does when its size changed: frames the set, and notes it.
    const refit = () =>
      act(() => {
        E().setPlanView({ centre: { x: 0, z: 0 }, metresPerPixel: 0.01 })
        notePlanFitted()
        notePlanFrame()
      })
    size(false)
    rig('light', leftTarget, low)
    notePlanFitted()
    const cleared = (500 - (432 - 22) + 1) * 0.01
    render(<SideView />)
    expect(E().planView.centre.z).toBeCloseTo(cleared, 9)
    size(true)
    refit()
    size(false)
    refit()
    expect(E().planView.centre.z).toBeCloseTo(cleared, 9)
    // A Fit the person asked for stays as framed.
    act(() => requestPlanFit())
    refit()
    expect(E().planView.centre.z).toBe(0)
  })
})
