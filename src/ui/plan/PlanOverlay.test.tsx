// @vitest-environment jsdom
import { PLAN_INK } from './planInk'
import { useAppearanceStore } from '../../store/appearanceStore'
import { act, fireEvent, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import { gelTint, linearToSrgbHex } from '../../core/light/gels'
import { SOFTBOX_DEFAULTS, type Softbox } from '../../core/light/modifiers/softbox'
import { forwardOf } from '../../core/scene/aim'
import { addNode, removeNode, setTarget, updateNode } from '../../core/scene/edit'
import { createBoard, createCamera, createEmptyScene, createFrame, createLight, createProp, createWall } from '../../core/schema/factory'
import { wallTransform } from '../../core/scene/walls'
import { planToScreen } from '../../core/view/plan'
import { labelBox } from '../../core/view/planLabels'
import { registerObject } from '../../engine/objectRegistry'
import { endTargetPreview, notePlanFrame, pickPlan, planFitBoxes, setPlanDragging } from '../../engine/plan/planScene'
import { setLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { PlanOverlay } from './PlanOverlay'
import type { BoardNode, PlacedNode, WallNode } from '../../core/schema/types'
import type { ObstacleBox } from '../../engine/obstacleBoxes'

const obstacles = vi.hoisted(() => ({ boxes: null as ObstacleBox[] | null }))
vi.mock('../../engine/obstacleBoxes', () => ({ getObstacleBoxes: () => obstacles.boxes }))
const planFit = vi.hoisted(() => ({ requested: 0 }))
vi.mock('../../engine/plan/PlanCamera', () => ({ requestPlanFit: () => void planFit.requested++ }))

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
  obstacles.boxes = null
  for (const u of unregister.splice(0)) u()
  setLiveViews(null)
  setPlanDragging(null)
  endTargetPreview(false)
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

  // Owner checkpoint 2: where a light shines and a camera looks, with the spread written beside it.
  it('a spot facing east shows its beam as a wedge of its cone angle opening east, labelled with the angle', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Fresnel 1'), id: 'l', coneDeg: 30 }))
    place('l', [1, 2, 2], -Math.PI / 2)
    render(<PlanOverlay />)
    const [apex, left, end] = pathPoints(screen.getByTestId('beam-l').getAttribute('d')!)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
    expect(apex!.x).toBeCloseTo(at.x, 6)
    expect(apex!.y).toBeCloseTo(at.y, 6)
    expect(angleDeg(apex!, left!, end!)).toBeCloseTo(30, 6)
    expect((left!.x + end!.x) / 2).toBeGreaterThan(apex!.x + 40)
    expect(Math.abs((left!.y + end!.y) / 2 - apex!.y)).toBeLessThan(1e-6)
    const label = screen.getByTestId('beam-angle-l')
    expect(label.textContent).toBe('30° beam')
    expect(Number(label.getAttribute('x'))).toBeGreaterThan(at.x)
    // Its name goes to its left, clear of the beam and the angle.
    const name = screen.getByText('Fresnel 1')
    expect(name.getAttribute('text-anchor')).toBe('end')
    expect(Number(name.getAttribute('x'))).toBeLessThan(at.x)
  })

  it('a spot aimed straight down shows the pool it lights on the floor: a circle of radius height x tan(cone / 2), labelled', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Fresnel 1'), id: 'l', coneDeg: 30 }))
    const g = place('l', [1, 2, 2])
    g.rotation.x = -Math.PI / 2
    g.updateMatrixWorld(true)
    render(<PlanOverlay />)
    const pool = screen.getByTestId('beam-l')
    expect(pool.tagName).toBe('circle')
    const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
    expect(Number(pool.getAttribute('cx'))).toBeCloseTo(at.x, 6)
    expect(Number(pool.getAttribute('cy'))).toBeCloseTo(at.y, 6)
    expect(Number(pool.getAttribute('r'))).toBeCloseTo((2 * Math.tan((15 * Math.PI) / 180)) / VIEW.metresPerPixel, 6)
    expect(screen.getByTestId('beam-angle-l').textContent).toBe('30° beam')
  })

  it('a panel facing east shows a half disc opening east, labelled 180°; a bulb a circle all round, unlabelled', () => {
    S().apply((d) => addNode(d, { ...createLight('panel', 'Panel 1'), id: 's' }))
    S().apply((d) => addNode(d, { ...createLight('point', 'Practical bulb 1'), id: 'p' }))
    place('s', [1, 2, 2], -Math.PI / 2)
    place('p', [-1, 1, 0])
    render(<PlanOverlay />)
    const pts = pathPoints(screen.getByTestId('beam-s').getAttribute('d')!)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
    // Apex, the left edge (due north), the front (due east), the right edge (due south).
    expect(pts[1]!.x).toBeCloseTo(at.x, 6)
    expect(pts[1]!.y).toBeLessThan(at.y)
    expect(pts[2]!.x).toBeGreaterThan(at.x)
    expect(pts[2]!.y).toBeCloseTo(at.y, 6)
    expect(pts[3]!.x).toBeCloseTo(at.x, 6)
    expect(pts[3]!.y).toBeGreaterThan(at.y)
    expect(screen.getByTestId('beam-angle-s').textContent).toBe('180° beam')
    expect(screen.getByTestId('beam-p').tagName).toBe('circle')
    expect(screen.queryByTestId('beam-angle-p')).toBeNull()
  })

  describe('a soft box fitted to a lamp', () => {
    const boxed = (id: string, box: Partial<Softbox> = {}, lightType: 'mono' | 'spot' = 'mono') =>
      S().apply((d) => addNode(d, { ...createLight(lightType, 'Boxed'), id, modifier: { ...SOFTBOX_DEFAULTS, ...box } }))
    const length = (el: Element) => Math.hypot(Number(el.getAttribute('x2')) - Number(el.getAttribute('x1')), Number(el.getAttribute('y2')) - Number(el.getAttribute('y1')))

    it('draws its box face across its aim, in front of the lamp, as long as the face is wide, with a half disc beam of 180°', () => {
      boxed('b')
      place('b', [1, 2, 2], -Math.PI / 2)
      render(<PlanOverlay />)
      const face = screen.getByTestId('box-b')
      expect(length(face)).toBeCloseTo(0.9 / VIEW.metresPerPixel, 6)
      const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
      // Facing east: the line is vertical on the screen, east of the lamp dot.
      expect(Number(face.getAttribute('x1'))).toBeGreaterThan(at.x)
      expect(Number(face.getAttribute('x1'))).toBeCloseTo(Number(face.getAttribute('x2')), 6)
      expect(screen.getByTestId('beam-angle-b').textContent).toBe('180° beam')
    })

    it('draws a box rolled a quarter turn at its height across the aim', () => {
      boxed('b', { rollDeg: 90 })
      place('b', [1, 2, 2], -Math.PI / 2)
      render(<PlanOverlay />)
      expect(length(screen.getByTestId('box-b'))).toBeCloseTo(1.2 / VIEW.metresPerPixel, 6)
    })

    it('draws a gridded box as a wedge of the grid angle, labelled', () => {
      boxed('b', { grid: true, gridDeg: 40 })
      place('b', [1, 2, 2], -Math.PI / 2)
      render(<PlanOverlay />)
      const [apex, left, end] = pathPoints(screen.getByTestId('beam-b').getAttribute('d')!)
      expect(angleDeg(apex!, left!, end!)).toBeCloseTo(40, 6)
      expect(screen.getByTestId('beam-angle-b').textContent).toBe('40° grid')
      expect(screen.getByTestId('box-b')).toBeInTheDocument()
    })

    it('aimed straight down, draws the face as seen from above: its rectangle, to scale, centred on the lamp dot', () => {
      boxed('b', { widthCm: 90, heightCm: 120 })
      const g = place('b', [1, 2, 2])
      g.rotation.x = -Math.PI / 2
      g.updateMatrixWorld(true)
      render(<PlanOverlay />)
      const face = screen.getByTestId('box-b')
      expect(face.tagName).toBe('polygon')
      const pts = face.getAttribute('points')!.split(' ').map((p) => p.split(',').map(Number) as [number, number])
      expect(pts).toHaveLength(4)
      const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
      const xs = pts.map((p) => p[0])
      const ys = pts.map((p) => p[1])
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(at.x, 6)
      expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(at.y, 6)
      // An unturned lamp pitched down: the face's width along x, its height along z, on the screen as on the floor.
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.9 / VIEW.metresPerPixel, 6)
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1.2 / VIEW.metresPerPixel, 6)
    })

    it('draws a box that is off as the bare lamp: a wedge of its cone, no face', () => {
      S().apply((d) => addNode(d, { ...createLight('mono', 'Boxed'), id: 'b', coneDeg: 55, modifier: { ...SOFTBOX_DEFAULTS, enabled: false } }))
      place('b', [1, 2, 2], -Math.PI / 2)
      render(<PlanOverlay />)
      expect(screen.queryByTestId('box-b')).toBeNull()
      expect(screen.getByTestId('beam-angle-b').textContent).toBe('55° beam')
    })
  })

  it('a bare monolight draws a spot wedge of its cone', () => {
    S().apply((d) => addNode(d, { ...createLight('mono', 'Mono'), id: 'm', coneDeg: 55 }))
    place('m', [1, 2, 2], -Math.PI / 2)
    render(<PlanOverlay />)
    const [apex, left, end] = pathPoints(screen.getByTestId('beam-m').getAttribute('d')!)
    expect(angleDeg(apex!, left!, end!)).toBeCloseTo(55, 6)
    expect(screen.getByTestId('beam-angle-m').textContent).toBe('55° beam')
    expect(screen.queryByTestId('box-m')).toBeNull()
  })

  it('a gelled light’s beam is filled with the gel’s colour at full brightness, its outline unchanged; an ungelled one keeps the light fill', () => {
    const blue = { kind: 'named', id: 'blue' } as const
    S().apply((d) => addNode(d, { ...createLight('spot', 'Gelled'), id: 'g', colorKelvin: 3200, gel: blue }))
    S().apply((d) => addNode(d, { ...createLight('point', 'Gelled bulb'), id: 'b', gel: { kind: 'custom', color: '#ff0000' } }))
    S().apply((d) => addNode(d, { ...createLight('spot', 'Plain'), id: 'n' }))
    place('g', [1, 2, 2], -Math.PI / 2)
    place('b', [-1, 1, 0])
    place('n', [-2, 2, -2], -Math.PI / 2)
    render(<PlanOverlay />)
    const gelled = screen.getByTestId('beam-g')
    expect(gelled.getAttribute('fill')).toBe(linearToSrgbHex(gelTint(3200, blue)))
    expect(gelled.getAttribute('fill')).not.toBe(PLAN_INK.lightFill)
    expect(gelled.getAttribute('stroke')).toBe(PLAN_INK.light)
    expect(screen.getByTestId('beam-b').getAttribute('fill')).toBe('#ff0000')
    expect(screen.getByTestId('beam-b').getAttribute('stroke')).toBe(PLAN_INK.light)
    expect(screen.getByTestId('beam-n').getAttribute('fill')).toBe(PLAN_INK.lightFill)
    expect(screen.getByTestId('beam-n').getAttribute('stroke')).toBe(PLAN_INK.light)
  })

  it('a camera’s horizontal field of view is written beside it', () => {
    S().apply((d) => addNode(d, { ...createCamera('Cam A'), id: 'c', focalLength: 50, focusDistance: 3 }))
    place('c', [1, 1.5, 2], -Math.PI / 2)
    render(<PlanOverlay />)
    const label = screen.getByTestId('fov-angle-c')
    expect(label.textContent).toBe('40° view')
    expect(Number(label.getAttribute('x'))).toBeGreaterThan(planToScreen(VIEW, RECT, { x: 1, z: 2 }).x)
  })

  it('marks where the next add goes (a tapped floor point) with a cross there, and nothing without one', () => {
    const { rerender } = render(<PlanOverlay />)
    expect(screen.queryByTestId('add-point')).toBeNull()
    act(() => useEditorStore.getState().setAddPoint({ x: 1, y: 0, z: 2 }))
    rerender(<PlanOverlay />)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 2 })
    expect(screen.getByTestId('add-point').getAttribute('transform')).toBe(`translate(${at.x} ${at.y})`)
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

  it('a Fit button beside the scale bar asks the plan to frame the set again, changing nothing in the document (plan-fit design, rule 3)', () => {
    planFit.requested = 0
    render(<PlanOverlay />)
    const fit = screen.getByRole('button', { name: 'Fit' })
    expect(fit.className).toContain('h-11')
    const doc = S().doc
    fireEvent.click(fit)
    expect(planFit.requested).toBe(1)
    expect(S().doc).toBe(doc)
    expect(S().canUndo).toBe(false)
  })

  it('Fit says what it frames, and shows a focus ring for the keyboard (old minor E5)', () => {
    render(<PlanOverlay />)
    const fit = screen.getByRole('button', { name: 'Fit' })
    expect(fit).toHaveAccessibleDescription('Frames the whole set')
    expect(fit.className).toContain('focus-visible:ring-2')
  })

  it('the Fit button stands just right of the scale bar, inside the visible plan (clear of a camera inset on the left, above a drawer below)', () => {
    const area = { x: RECT.x + 300, y: RECT.y, width: RECT.width - 300, height: RECT.height - 100 }
    render(<PlanOverlay visible={() => area} />)
    const bar = screen.getByTestId('scale-bar')
    const barRight = area.x + 16 + Number(bar.getAttribute('data-px'))
    const fit = screen.getByRole('button', { name: 'Fit' })
    const left = Number.parseFloat(fit.style.left)
    const top = Number.parseFloat(fit.style.top)
    expect(left).toBeGreaterThanOrEqual(barRight + 8)
    expect(left + 44).toBeLessThanOrEqual(area.x + area.width)
    expect(top).toBeGreaterThanOrEqual(area.y)
    expect(top + 44).toBeLessThanOrEqual(area.y + area.height)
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
    const q = (S().doc.nodes.b as PlacedNode).transform.rotation
    const want = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)
    expect(q.x).toBeCloseTo(want.x, 9)
    expect(q.y).toBeCloseTo(want.y, 9)
    expect(q.z).toBeCloseTo(want.z, 9)
    expect(q.w).toBeCloseTo(want.w, 9)
    expect(g.quaternion.y).toBeCloseTo(want.y, 9)
    S().undo()
    expect((S().doc.nodes.b as PlacedNode).transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 })
    expect(S().canUndo).toBe(false)
  })

  describe('the rotate handle follows the angle swept round the object (fine transform 6)', () => {
    const deg = (d: number) => (d * Math.PI) / 180
    /** A box at (1, 0.5, 2) turned by `yawDeg`, selected, and the page point `r` px from its centre in the direction of yaw `atDeg`. */
    function turnedBox(yawDeg: number) {
      S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'b' }))
      S().load(S().doc)
      const g = place('b', [1, 0.5, 2], deg(yawDeg), new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
      act(() => E().select('b'))
      render(<PlanOverlay />)
      const centre = planToScreen(VIEW, RECT, { x: 1, z: 2 })
      // Seen from above with north up, yaw a faces (-sin a, -cos a) on the floor: up the screen at 0, to the left at 90°.
      const at = (atDeg: number, r = 90) => ({ clientX: centre.x - r * Math.sin(deg(atDeg)), clientY: centre.y - r * Math.cos(deg(atDeg)) })
      return { g, handle: screen.getByRole('slider', { name: 'Turn Box 1' }), at }
    }
    const yawOfDoc = () => new THREE.Euler().setFromQuaternion(new THREE.Quaternion().copy((S().doc.nodes.b as PlacedNode).transform.rotation as THREE.Quaternion), 'YXZ').y

    it('with Snap (Ctrl held) in 15° steps from the start: from 7°, a 50° sweep turns it to 52°; the readout shows +45°, cleared on release', () => {
      useEditorStore.setState({ rotateStepDeg: 15 })
      const { handle, at } = turnedBox(7)
      fireEvent.pointerDown(handle, { pointerId: 5, ...at(7), isPrimary: true })
      for (const a of [17, 27, 37, 47, 57]) fireEvent.pointerMove(handle, { pointerId: 5, ...at(a), ctrlKey: true })
      expect(E().dragReadout?.text).toBe('+45.0° · Snap')
      fireEvent.pointerUp(handle, { pointerId: 5, ...at(57) })
      expect(E().dragReadout).toBeNull()
      // The document keeps a rotation to 1e-6 or so.
      expect(yawOfDoc()).toBeCloseTo(deg(52), 6)
      // One undo step (the document had it unturned: the object was turned in 3D only, for the test).
      S().undo()
      expect((S().doc.nodes.b as PlacedNode).transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 })
      expect(S().canUndo).toBe(false)
    })

    it('with Fine on, a quarter turn of the finger turns it 9°; Shift is Fine too; one undo step per drag', () => {
      useEditorStore.setState({ fineEnabled: true })
      const { g, handle, at } = turnedBox(0)
      fireEvent.pointerDown(handle, { pointerId: 5, ...at(0), isPrimary: true })
      for (const a of [-30, -60, -90]) fireEvent.pointerMove(handle, { pointerId: 5, ...at(a) })
      expect(E().dragReadout?.text).toBe('−9.0° · Fine')
      fireEvent.pointerUp(handle, { pointerId: 5, ...at(-90) })
      expect(yawOfDoc()).toBeCloseTo(deg(-9), 9)
      useEditorStore.setState({ fineEnabled: false })
      // A press off the handle's line does not jump: the turn counts from where the finger went down.
      fireEvent.pointerDown(handle, { pointerId: 6, ...at(40), isPrimary: true })
      fireEvent.pointerMove(handle, { pointerId: 6, ...at(70), shiftKey: true })
      expect(g.rotation.y).toBeCloseTo(deg(-6), 9)
      fireEvent.pointerUp(handle, { pointerId: 6, ...at(70) })
      expect(yawOfDoc()).toBeCloseTo(deg(-6), 9)
      S().undo()
      expect(yawOfDoc()).toBeCloseTo(deg(-9), 9)
    })

    it('a pan of the plan mid-turn keeps the turn about the object (the angle is measured on the floor)', () => {
      const { handle, at } = turnedBox(0)
      fireEvent.pointerDown(handle, { pointerId: 5, ...at(0), isPrimary: true })
      // Another finger pans the plan 200 px right and 100 px down: the box is drawn there now.
      const panned = { centre: { x: VIEW.centre.x - 2, z: VIEW.centre.z - 1 }, metresPerPixel: VIEW.metresPerPixel }
      act(() => useEditorStore.setState({ planView: panned }))
      const c = planToScreen(panned, RECT, { x: 1, z: 2 })
      // East of the box where it is drawn now: a quarter turn clockwise.
      for (const a of [-30, -60, -90]) {
        const p = at(a)
        fireEvent.pointerMove(handle, { pointerId: 5, clientX: p.clientX + c.x - planToScreen(VIEW, RECT, { x: 1, z: 2 }).x, clientY: p.clientY + c.y - planToScreen(VIEW, RECT, { x: 1, z: 2 }).y })
      }
      fireEvent.pointerUp(handle, { pointerId: 5, clientX: c.x + 90, clientY: c.y })
      expect(yawOfDoc()).toBeCloseTo(deg(-90), 6)
    })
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

describe('PlanOverlay: aiming (M3 Task 4)', () => {
  /** A light (or camera) node 'n' at `p`, its object placed where the document says (as SceneNodes would). */
  function aimedLight(p: [number, number, number], target: { x: number; y: number; z: number } | null, lightType: 'spot' | 'sun' = 'spot') {
    S().apply((d) => {
      addNode(d, { ...createLight(lightType, 'Key'), id: 'n', transform: { position: { x: p[0], y: p[1], z: p[2] }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
      if (target) setTarget(d, null, 'n', target)
    })
    S().load(S().doc)
    const q = (S().doc.nodes.n as PlacedNode).transform.rotation
    const g = place('n', p)
    g.quaternion.set(q.x, q.y, q.z, q.w)
    g.updateMatrixWorld(true)
    return g
  }

  it('an aimed light shows its target dot at the target with a dashed line from the light; no direction tick', () => {
    aimedLight([0, 2, 0], { x: 2, y: 1.6, z: 1 })
    render(<PlanOverlay />)
    const dot = screen.getByTestId('target-dot-n')
    const t = planToScreen(VIEW, RECT, { x: 2, z: 1 })
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(t.x, 6)
    expect(Number(dot.getAttribute('cy'))).toBeCloseTo(t.y, 6)
    const line = screen.getByTestId('aim-line-n')
    const at = planToScreen(VIEW, RECT, { x: 0, z: 0 })
    expect(Number(line.getAttribute('x1'))).toBeCloseTo(at.x, 6)
    expect(Number(line.getAttribute('x2'))).toBeCloseTo(t.x, 6)
    expect(line.getAttribute('stroke-dasharray')).toBeTruthy()
    expect(screen.queryByTestId('direction-tick-n')).toBeNull()
  })

  it('a free light shows a 24 px direction tick along its heading instead; a sun shows neither', () => {
    const g = aimedLight([0, 2, 0], null)
    // Facing east.
    g.rotation.y = -Math.PI / 2
    g.updateMatrixWorld(true)
    render(<PlanOverlay />)
    expect(screen.queryByTestId('target-dot-n')).toBeNull()
    const tick = screen.getByTestId('direction-tick-n')
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((a) => Number(tick.getAttribute(a)))
    expect(Math.hypot(x2! - x1!, y2! - y1!)).toBeCloseTo(24, 6)
    expect(x2!).toBeGreaterThan(x1!)
    expect(y2!).toBeCloseTo(y1!, 6)
  })

  it('a sun has no target dot and no direction tick', () => {
    aimedLight([3, 4, 3], null, 'sun')
    render(<PlanOverlay />)
    expect(screen.queryByTestId('direction-tick-n')).toBeNull()
    expect(screen.queryByTestId('target-dot-n')).toBeNull()
  })

  it('dragging the selected light’s target dot moves the target on the floor (height kept) and turns the light, in one undo step', () => {
    const g = aimedLight([0, 2, 0], { x: 2, y: 1.6, z: 0 })
    act(() => E().select('n'))
    useEditorStore.setState({ snapEnabled: false })
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Target of Key' })
    const t0 = planToScreen(VIEW, RECT, { x: 2, z: 0 })
    expect(Number(handle.getAttribute('data-x'))).toBeCloseTo(t0.x, 6)
    fireEvent.pointerDown(handle, { pointerId: 7, clientX: t0.x, clientY: t0.y, isPrimary: true })
    // 100 px down the screen: +1 m along z.
    fireEvent.pointerMove(handle, { pointerId: 7, clientX: t0.x, clientY: t0.y + 50 })
    act(() => notePlanFrame())
    // While dragging: the distance from the light to its target.
    expect(screen.getByTestId('target-distance')).toHaveTextContent(`${Math.hypot(2, 0.4, 0.5).toFixed(2)} m`)
    fireEvent.pointerMove(handle, { pointerId: 7, clientX: t0.x, clientY: t0.y + 100 })
    // The light turns as the target moves, before anything is committed.
    const live = forwardOf({ x: g.quaternion.x, y: g.quaternion.y, z: g.quaternion.z, w: g.quaternion.w })
    const want = { x: 2, y: -0.4, z: 1 }
    const len = Math.hypot(want.x, want.y, want.z)
    expect(live.x).toBeCloseTo(want.x / len, 9)
    expect(live.z).toBeCloseTo(want.z / len, 9)
    expect(S().doc.nodes.n).toMatchObject({ target: { x: 2, y: 1.6, z: 0 } })
    fireEvent.pointerUp(handle, { pointerId: 7, clientX: t0.x, clientY: t0.y + 100 })
    const n = S().doc.nodes.n as PlacedNode
    expect(n.kind === 'light' && n.target).toEqual({ x: 2, y: 1.6, z: 1 })
    const f = forwardOf(n.transform.rotation)
    expect(f.x).toBeCloseTo(want.x / len, 9)
    expect(f.y).toBeCloseTo(want.y / len, 9)
    S().undo()
    expect(S().doc.nodes.n).toMatchObject({ target: { x: 2, y: 1.6, z: 0 } })
    expect(S().canUndo).toBe(false)
  })

  it('a target dot dragged past the scene’s edge stops there, and the readout shows the move it got, not the pointer’s (ruling R8)', () => {
    S().load({ ...S().doc, bounds: { width: 6, depth: 20, height: 8 } })
    aimedLight([0, 2, 0], { x: 2, y: 1.6, z: 0 })
    act(() => E().select('n'))
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Target of Key' })
    const t0 = planToScreen(VIEW, RECT, { x: 2, z: 0 })
    fireEvent.pointerDown(handle, { pointerId: 7, clientX: t0.x, clientY: t0.y, isPrimary: true })
    // 3 m east: past the edge at x = 3, so the target stops 1 m east.
    fireEvent.pointerMove(handle, { pointerId: 7, clientX: t0.x + 300, clientY: t0.y })
    expect(E().dragReadout?.text).toBe('+1.00 m along X')
    fireEvent.pointerUp(handle, { pointerId: 7, clientX: t0.x + 300, clientY: t0.y })
    expect(E().dragReadout).toBeNull()
    const n = S().doc.nodes.n as PlacedNode
    expect(n.kind === 'light' && n.target).toEqual({ x: 3, y: 1.6, z: 0 })
  })

  it('an unselected light’s target dot is drawn but takes no presses (it would cover the object it is aimed at)', () => {
    aimedLight([0, 2, 0], { x: 2, y: 1.6, z: 0 })
    render(<PlanOverlay />)
    expect(screen.getByTestId('target-dot-n')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Target of Key' })).toBeNull()
  })

  it('an aimed light has no rotate handle (aim-lock design, rule 4); a free light has one', () => {
    aimedLight([0, 2, 0], { x: 0, y: 1.6, z: -2 })
    act(() => E().select('n'))
    const { unmount } = render(<PlanOverlay />)
    expect(screen.queryByRole('slider', { name: 'Turn Key' })).toBeNull()
    unmount()
    S().apply((d) => setTarget(d, null, 'n', null))
    render(<PlanOverlay />)
    expect(screen.getByRole('slider', { name: 'Turn Key' })).toBeInTheDocument()
  })

  it('every aimed light carries a target mark on its symbol, selected or not; a free one has none (aim-lock design, rule 10)', () => {
    aimedLight([0, 2, 0], { x: 0, y: 1.6, z: -2 })
    const { unmount } = render(<PlanOverlay />)
    expect(screen.getByTestId('aimed-mark-n')).toBeInTheDocument()
    unmount()
    S().apply((d) => setTarget(d, null, 'n', null))
    render(<PlanOverlay />)
    expect(screen.queryByTestId('aimed-mark-n')).toBeNull()
  })

  it('a target dot dropped on an object takes its top as its height, no higher than 1.6 m; on empty floor it keeps its height (aim-lock design, rule 8)', () => {
    aimedLight([0, 2, 0], { x: 2, y: 1.6, z: 0 })
    act(() => E().select('n'))
    useEditorStore.setState({ snapEnabled: false })
    obstacles.boxes = [
      { id: 't', kind: 'prop', min: { x: 1.5, y: 0, z: 0.5 }, max: { x: 2.5, y: 0.75, z: 1.5 } },
      { id: 'c', kind: 'prop', min: { x: 1.5, y: 0, z: -2.5 }, max: { x: 2.5, y: 2.2, z: -1.5 } },
      { id: 'w', kind: 'wall', min: { x: 1.5, y: 0, z: 2.5 }, max: { x: 2.5, y: 2.5, z: 3.5 } },
    ]
    render(<PlanOverlay />)
    const drop = (dz: number) => {
      const handle = screen.getByRole('button', { name: 'Target of Key' })
      const from = { x: Number(handle.getAttribute('data-x')), y: Number(handle.getAttribute('data-y')) }
      fireEvent.pointerDown(handle, { pointerId: 7, clientX: from.x, clientY: from.y, isPrimary: true })
      fireEvent.pointerMove(handle, { pointerId: 7, clientX: from.x, clientY: from.y + dz * 100 })
      fireEvent.pointerUp(handle, { pointerId: 7, clientX: from.x, clientY: from.y + dz * 100 })
      return (S().doc.nodes.n as PlacedNode & { target: { y: number; z: number } }).target
    }
    // Each drop starts where the last ended. Onto the table (z 0.5 to 1.5, top 0.75 m).
    expect(drop(1)).toMatchObject({ y: 0.75, z: 1 })
    // Onto a wall (z 3): not a subject, the height is kept.
    expect(drop(2)).toMatchObject({ y: 0.75, z: 3 })
    // Onto empty floor (z 0): the height is kept.
    expect(drop(-3)).toMatchObject({ y: 0.75, z: 0 })
    // Onto the tall cabinet (top 2.2 m, z -2): 1.6 m.
    expect(drop(-2)).toMatchObject({ y: 1.6, z: -2 })
  })

  it('while an aimed light is dragged, its distance to its target is shown', () => {
    aimedLight([0, 2, 0], { x: 3, y: 1.6, z: 4 })
    render(<PlanOverlay />)
    expect(screen.queryByTestId('target-distance')).toBeNull()
    act(() => {
      setPlanDragging('n')
      notePlanFrame()
    })
    expect(screen.getByTestId('target-distance')).toHaveTextContent(`${Math.hypot(3, 0.4, 4).toFixed(2)} m`)
  })
})

describe('PlanOverlay: names stay in the visible plan (fix round 1)', () => {
  // The drawer covers the right 300 px of the 800 px editor view: the plan in view ends at x 500.
  const visible = (r: { x: number; y: number; width: number; height: number }) => ({ ...r, width: r.width - 300 })

  it('a name that would run past the visible plan’s right edge goes to the left of its symbol', () => {
    S().apply((d) => addNode(d, { ...createLight('point', 'Fresnel spot 1'), id: 'l' }))
    // A bulb (no beam, so no facing) 40 px left of the edge: drawn x 460.
    place('l', [(460 - 400) * 0.01, 2, 0])
    render(<PlanOverlay visible={visible} />)
    const name = screen.getByText('Fresnel spot 1')
    expect(name.getAttribute('text-anchor')).toBe('end')
    expect(Number(name.getAttribute('x'))).toBeLessThan(460)
  })

  it('a name with room to its right stays there', () => {
    S().apply((d) => addNode(d, { ...createLight('point', 'Fresnel spot 1'), id: 'l' }))
    place('l', [(200 - 400) * 0.01, 2, 0])
    render(<PlanOverlay visible={visible} />)
    expect(screen.getByText('Fresnel spot 1').getAttribute('text-anchor')).toBe('start')
  })

  it('a camera near the edge too', () => {
    S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'c' }))
    // Facing north (its name would go right), 30 px left of the edge.
    place('c', [(470 - 400) * 0.01, 1.6, 0])
    render(<PlanOverlay visible={visible} />)
    expect(screen.getByText('Camera 1').getAttribute('text-anchor')).toBe('end')
  })
})

describe('PlanOverlay: walls (M3 Task 5)', () => {
  /** An L of walls a (0,0)->(4,0) and b (4,0)->(4,3), their objects placed as SceneNodes would (a unit box in a group at wallTransform). */
  function lWalls() {
    S().apply((d) => {
      addNode(d, { ...createWall({ x: 0, z: 0 }, { x: 4, z: 0 }, 'Wall 1')!, id: 'a' })
      addNode(d, { ...createWall({ x: 4, z: 0 }, { x: 4, z: 3 }, 'Wall 2')!, id: 'b' })
    })
    S().load(S().doc)
    const groups: Record<string, THREE.Group> = {}
    for (const id of ['a', 'b']) {
      const t = wallTransform(S().doc.nodes[id] as WallNode)
      const g = place(id, [t.position.x, t.position.y, t.position.z], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
      g.quaternion.set(t.rotation.x, t.rotation.y, t.rotation.z, t.rotation.w)
      g.scale.set(t.scale.x, t.scale.y, t.scale.z)
      g.updateMatrixWorld(true)
      groups[id] = g
    }
    return groups
  }
  const wall = (id: string) => S().doc.nodes[id] as WallNode

  it('the small plan frames the objects, not the walls: walls run along the set, and framing them is framing the set (old minor D7)', () => {
    lWalls()
    S().apply((d) => addNode(d, { ...createProp('box', 'Table'), id: 't' }))
    place('t', [1, 0.5, 1], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    const boxes = planFitBoxes()
    expect(boxes).toHaveLength(1)
    expect(boxes[0]!.minX).toBeCloseTo(0.5, 6)
    expect(boxes[0]!.maxZ).toBeCloseTo(1.5, 6)
  })

  it('a selected wall shows a 44 px handle on each of its corners and no rotate handle', () => {
    lWalls()
    act(() => E().select('a'))
    render(<PlanOverlay />)
    const start = screen.getByRole('button', { name: 'Corner of Wall 1 at its start' })
    const end = screen.getByRole('button', { name: 'Corner of Wall 1 at its end' })
    const s = planToScreen(VIEW, RECT, { x: 0, z: 0 })
    const e = planToScreen(VIEW, RECT, { x: 4, z: 0 })
    expect([Number(start.getAttribute('data-x')), Number(start.getAttribute('data-y'))]).toEqual([s.x, s.y])
    expect([Number(end.getAttribute('data-x')), Number(end.getAttribute('data-y'))]).toEqual([e.x, e.y])
    expect(Number(start.querySelector('circle')!.getAttribute('r'))).toBe(22)
    expect(screen.queryByRole('slider', { name: /^Turn/ })).toBeNull()
    expect(screen.getByTestId('selection-a')).toBeInTheDocument()
  })

  it('dragging a shared corner moves both walls (live, then committed) in one undo step', () => {
    const g = lWalls()
    act(() => E().select('a'))
    // Fine frees the corner's angle (walls snap to 15° whatever the Snap toggle, ruling R5).
    useEditorStore.setState({ fineEnabled: true })
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Corner of Wall 1 at its end' })
    const e = planToScreen(VIEW, RECT, { x: 4, z: 0 })
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: e.x, clientY: e.y, isPrimary: true })
    // 100 px right, 50 px down: +1 m x, +0.5 m z.
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: e.x + 100, clientY: e.y + 50 })
    // Live: both walls' objects follow before anything is committed.
    expect(wall('a').end).toEqual({ x: 4, z: 0 })
    expect(g.a!.scale.x).toBeCloseTo(Math.hypot(5, 0.5), 9)
    expect(g.b!.position.x).toBeCloseTo(4.5, 9)
    expect(g.b!.position.z).toBeCloseTo(1.75, 9)
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: e.x + 100, clientY: e.y + 50 })
    expect(wall('a').end).toEqual({ x: 5, z: 0.5 })
    expect(wall('b').start).toEqual({ x: 5, z: 0.5 })
    expect(wall('b').end).toEqual({ x: 4, z: 3 })
    S().undo()
    expect(wall('a').end).toEqual({ x: 4, z: 0 })
    expect(wall('b').start).toEqual({ x: 4, z: 0 })
    expect(S().canUndo).toBe(false)
  })

  it('a corner dragged onto another wall end within 15 cm snaps onto it; a tap on a corner changes nothing', () => {
    lWalls()
    act(() => E().select('b'))
    useEditorStore.setState({ snapEnabled: false })
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Corner of Wall 2 at its end' })
    const e = planToScreen(VIEW, RECT, { x: 4, z: 3 })
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: e.x, clientY: e.y, isPrimary: true })
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: e.x, clientY: e.y })
    expect(S().canUndo).toBe(false)
    // Onto (0, 0), Wall 1's start, from 10 cm off.
    const to = planToScreen(VIEW, RECT, { x: 0.1, z: -0.05 })
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: e.x, clientY: e.y, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: to.x, clientY: to.y })
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: to.x, clientY: to.y })
    expect(wall('b').end).toEqual({ x: 0, z: 0 })
  })

  it('a corner snaps to 15° from the wall’s other end with Snap off; Fine (or Shift) frees the angle, and ends still snap (ruling R5)', () => {
    lWalls()
    act(() => E().select('a'))
    useEditorStore.setState({ snapEnabled: false, fineEnabled: false })
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Corner of Wall 1 at its end' })
    const e = planToScreen(VIEW, RECT, { x: 4, z: 0 })
    // 100 px right, 50 px down: (5, 0.5), 5.7° from Wall 1's start (0, 0): snapped to 0°, its length kept.
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: e.x, clientY: e.y, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: e.x + 100, clientY: e.y + 50 })
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: e.x + 100, clientY: e.y + 50 })
    expect(wall('a').end.x).toBeCloseTo(Math.hypot(5, 0.5), 9)
    expect(wall('a').end.z).toBeCloseTo(0, 9)
    // Shift held: free. From where the corner is now, to (5, 0.5).
    const now = planToScreen(VIEW, RECT, wall('a').end)
    const to = planToScreen(VIEW, RECT, { x: 5, z: 0.5 })
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: now.x, clientY: now.y, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: to.x, clientY: to.y, shiftKey: true })
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: to.x, clientY: to.y, shiftKey: true })
    expect(wall('a').end.x).toBeCloseTo(5, 9)
    expect(wall('a').end.z).toBeCloseTo(0.5, 9)
  })

  it('with Fine on, a corner dragged within 15 cm of another wall’s end still snaps onto it', () => {
    lWalls()
    act(() => E().select('b'))
    useEditorStore.setState({ fineEnabled: true })
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Corner of Wall 2 at its end' })
    const e = planToScreen(VIEW, RECT, { x: 4, z: 3 })
    const to = planToScreen(VIEW, RECT, { x: 0.1, z: -0.05 })
    fireEvent.pointerDown(handle, { pointerId: 4, clientX: e.x, clientY: e.y, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: to.x, clientY: to.y })
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: to.x, clientY: to.y })
    expect(wall('b').end).toEqual({ x: 0, z: 0 })
  })

  it('a corner drag that would leave a wall with no length, or that is cancelled, puts the walls back', () => {
    const g = lWalls()
    act(() => E().select('a'))
    useEditorStore.setState({ snapEnabled: false })
    render(<PlanOverlay />)
    const handle = screen.getByRole('button', { name: 'Corner of Wall 1 at its end' })
    const e = planToScreen(VIEW, RECT, { x: 4, z: 0 })
    const onStart = planToScreen(VIEW, RECT, { x: 0, z: 0 })
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: e.x, clientY: e.y, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: onStart.x, clientY: onStart.y })
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: onStart.x, clientY: onStart.y })
    expect(wall('a').end).toEqual({ x: 4, z: 0 })
    expect(g.a!.scale.x).toBeCloseTo(4, 9)
    fireEvent.pointerDown(handle, { pointerId: 3, clientX: e.x, clientY: e.y, isPrimary: true })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: e.x + 100, clientY: e.y })
    fireEvent.pointerCancel(handle, { pointerId: 3, clientX: e.x + 100, clientY: e.y })
    expect(wall('a').end).toEqual({ x: 4, z: 0 })
    expect(g.a!.scale.x).toBeCloseTo(4, 9)
    expect(g.b!.position.x).toBeCloseTo(4, 9)
    expect(S().canUndo).toBe(false)
  })

  it('no corner handles in a read-only scene, or while the wall is dragged', () => {
    lWalls()
    act(() => E().select('a'))
    S().setReadOnly(true)
    const { unmount } = render(<PlanOverlay />)
    expect(screen.queryByRole('button', { name: /^Corner/ })).toBeNull()
    unmount()
    S().setReadOnly(false)
    render(<PlanOverlay />)
    act(() => {
      setPlanDragging('a')
      notePlanFrame()
    })
    expect(screen.queryByRole('button', { name: /^Corner/ })).toBeNull()
  })

  it('a dragged object is measured to other objects, not to walls', () => {
    lWalls()
    S().apply((d) => {
      addNode(d, { ...createProp('box', 'A'), id: 'p' })
      addNode(d, { ...createProp('box', 'B'), id: 'q' })
    })
    place('p', [2, 0.5, 1], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    place('q', [2, 0.5, 4], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    render(<PlanOverlay />)
    act(() => {
      setPlanDragging('p')
      notePlanFrame()
    })
    // Wall 1 is 0.45 m away; B is 2 m away.
    expect(screen.getByTestId('drag-distance')).toHaveTextContent('2.00 m')
  })
})

describe('PlanOverlay: the scene bounds (M3 Task 5b)', () => {
  it('draws the bounds as a 1.5 px dashed rectangle in the axis colour at their floor corners, the paper outside it darkened by 4%', () => {
    S().load(createEmptyScene('t', 0, { width: 6, depth: 4, height: 3 }))
    render(<PlanOverlay />)
    const outline = screen.getByTestId('plan-bounds-outline')
    const nw = planToScreen(VIEW, RECT, { x: -3, z: -2 })
    const se = planToScreen(VIEW, RECT, { x: 3, z: 2 })
    expect(Number(outline.getAttribute('x'))).toBeCloseTo(nw.x, 9)
    expect(Number(outline.getAttribute('y'))).toBeCloseTo(nw.y, 9)
    expect(Number(outline.getAttribute('width'))).toBeCloseTo(se.x - nw.x, 9)
    expect(Number(outline.getAttribute('height'))).toBeCloseTo(se.y - nw.y, 9)
    expect(outline).toHaveAttribute('stroke', PLAN_INK.bounds)
    expect(outline).toHaveAttribute('stroke-width', '1.5')
    expect(outline.getAttribute('stroke-dasharray')).toBeTruthy()
    expect(outline).toHaveAttribute('fill', 'none')
    // The tint: the whole overlay less the rectangle (even-odd), black at 4%.
    const tint = screen.getByTestId('plan-bounds-tint')
    expect(tint).toHaveAttribute('fill-rule', 'evenodd')
    expect(tint).toHaveAttribute('fill', '#000000')
    expect(tint).toHaveAttribute('fill-opacity', PLAN_INK.outsideOpacity)
    // Page corners for the e2e tests.
    const g = screen.getByTestId('plan-bounds')
    expect(Number(g.getAttribute('data-left'))).toBeCloseTo(nw.x, 9)
    expect(Number(g.getAttribute('data-bottom'))).toBeCloseTo(se.y, 9)
  })

  it('follows the bounds when they change', () => {
    render(<PlanOverlay />)
    expect(Number(screen.getByTestId('plan-bounds-outline').getAttribute('width'))).toBeCloseTo(20 / 0.01, 9)
    act(() => S().load({ ...S().doc, bounds: { width: 10, depth: 20, height: 8 } }))
    expect(Number(screen.getByTestId('plan-bounds-outline').getAttribute('width'))).toBeCloseTo(10 / 0.01, 9)
  })
})

describe('PlanOverlay: bounce boards (M3 Task 5c)', () => {
  /** A board 'b' standing at `p`, turned to `yaw` (or aimed at `target`), its object placed where the document says. */
  function board(p: [number, number, number], over: Partial<BoardNode> = {}, target: { x: number; y: number; z: number } | null = null) {
    S().apply((d) => {
      addNode(d, { ...createBoard('Bounce board 1'), id: 'b', ...over, transform: { position: { x: p[0], y: p[1], z: p[2] }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
      if (target) setTarget(d, null, 'b', target)
    })
    const q = (S().doc.nodes.b as PlacedNode).transform.rotation
    const g = place('b', p)
    g.quaternion.set(q.x, q.y, q.z, q.w)
    g.updateMatrixWorld(true)
    return g
  }

  it('draws a board as a thick line of its width, edge-on, turned to its heading, in its surface colour with a dark outline, and its name', () => {
    // Free, facing north (-Z): its panel runs east-west, 1.22 m (122 px) long.
    board([1, 1.3, 0])
    render(<PlanOverlay />)
    const line = screen.getByTestId('board-b')
    const a = planToScreen(VIEW, RECT, { x: 1 - 0.61, z: 0 })
    const b = planToScreen(VIEW, RECT, { x: 1 + 0.61, z: 0 })
    expect(Number(line.getAttribute('x1'))).toBeCloseTo(a.x, 6)
    expect(Number(line.getAttribute('x2'))).toBeCloseTo(b.x, 6)
    expect(Number(line.getAttribute('y1'))).toBeCloseTo(a.y, 6)
    expect(line.getAttribute('stroke')).toBe('#ffffff')
    expect(Number(line.getAttribute('stroke-width'))).toBeGreaterThanOrEqual(5)
    // White and silver get a dark outline under them.
    expect(screen.getByTestId('board-outline-b').getAttribute('stroke')).toBe(PLAN_INK.ink)
    expect(screen.getByText('Bounce board 1')).toBeTruthy()
  })

  it('a gold board is drawn gold with no outline; a black flag black', () => {
    board([0, 1.3, 0], { surface: 'gold' })
    const { unmount } = render(<PlanOverlay />)
    expect(screen.getByTestId('board-b').getAttribute('stroke')).toBe('#f0c36a')
    expect(screen.queryByTestId('board-outline-b')).toBeNull()
    unmount()
    S().apply((d) => updateNode(d, null, 'b', { surface: 'black' }))
    render(<PlanOverlay />)
    expect(screen.getByTestId('board-b').getAttribute('stroke')).toBe('#111111')
  })

  it('on dark paper the black flag is the one outlined (in the light ink), and white needs none: each board shows on its paper (p5 review I1)', () => {
    useAppearanceStore.setState({ dark: true })
    try {
      board([0, 1.3, 0], { surface: 'black' })
      const { unmount } = render(<PlanOverlay />)
      expect(screen.getByTestId('board-outline-b').getAttribute('stroke')).toBe(PLAN_INK.ink)
      unmount()
      S().apply((d) => updateNode(d, null, 'b', { surface: 'white' }))
      render(<PlanOverlay />)
      expect(screen.queryByTestId('board-outline-b')).toBeNull()
    } finally {
      useAppearanceStore.setState({ dark: false })
    }
  })

  it('an aimed board shows its target dot and the line to it; turned to face east, its line runs north-south', () => {
    board([0, 1.3, 0], {}, { x: 3, y: 1.3, z: 0 })
    render(<PlanOverlay />)
    const dot = screen.getByTestId('target-dot-b')
    const t = planToScreen(VIEW, RECT, { x: 3, z: 0 })
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(t.x, 6)
    const line = screen.getByTestId('board-b')
    expect(Number(line.getAttribute('x1'))).toBeCloseTo(Number(line.getAttribute('x2')), 6)
    expect(Math.abs(Number(line.getAttribute('y1')) - Number(line.getAttribute('y2')))).toBeCloseTo(122, 6)
  })

  it('a press near the board’s line, away from its centre, picks it', () => {
    board([0, 1.3, 0])
    const end = planToScreen(VIEW, RECT, { x: 0.55, z: 0.05 })
    expect(pickPlan(end.x, end.y).nodeId).toBe('b')
    const away = planToScreen(VIEW, RECT, { x: 0.55, z: 0.6 })
    expect(pickPlan(away.x, away.y).nodeId).toBeNull()
  })
})

describe('PlanOverlay: diffusion frames (M3 Task 5c-2)', () => {
  /** A Fresnel at (0, 1, 3) aimed north along -Z (level), and a 4x4 frame 1.5 m in front of it facing it, both placed as SceneNodes would. */
  function rig(frameAt: [number, number, number] = [0, 1, 1.5]) {
    S().apply((d) => {
      addNode(d, { ...createLight('spot', 'Fresnel spot 1'), id: 'l', coneDeg: 30, transform: { position: { x: 0, y: 1, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
      addNode(d, { ...createFrame('Diffusion frame 1'), id: 'f', transform: { position: { x: frameAt[0], y: frameAt[1], z: frameAt[2] }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
    })
    // A frame facing -Z has its cloth across the beam.
    place('l', [0, 1, 3])
    place('f', frameAt)
  }

  it('draws a frame as a white line of its width with a dashed outline, and its name', () => {
    rig()
    render(<PlanOverlay />)
    const line = screen.getByTestId('frame-f')
    expect(line.getAttribute('stroke')).toBe('#ffffff')
    expect(Math.abs(Number(line.getAttribute('x2')) - Number(line.getAttribute('x1')))).toBeCloseTo(122, 6)
    expect(screen.getByTestId('frame-outline-f').getAttribute('stroke-dasharray')).toBeTruthy()
    expect(screen.getByText('Diffusion frame 1')).toBeTruthy()
  })

  it('on dark paper a frame’s cloth carries dark dashes over it (never a white board), and beams and fans are filled stronger (deferred-minors A2)', () => {
    rig()
    const light = render(<PlanOverlay />)
    expect(screen.queryByTestId('frame-dash-f')).toBeNull()
    const beamLight = Number(screen.getByTestId('beam-l').getAttribute('fill-opacity'))
    const fanLight = Number(screen.getByTestId('fan-l').getAttribute('fill-opacity'))
    expect(beamLight).toBe(0.22)
    light.unmount()
    useAppearanceStore.setState({ dark: true })
    try {
      render(<PlanOverlay />)
      const dash = screen.getByTestId('frame-dash-f')
      expect(dash.getAttribute('stroke')).toBe(PLAN_INK.paper)
      expect(dash.getAttribute('stroke-dasharray')).toBeTruthy()
      const beamDark = Number(screen.getByTestId('beam-l').getAttribute('fill-opacity'))
      const fanDark = Number(screen.getByTestId('fan-l').getAttribute('fill-opacity'))
      expect(beamDark).toBeGreaterThanOrEqual(0.4)
      expect(fanDark).toBeGreaterThan(fanLight)
      expect(fanDark).toBeLessThan(beamDark)
    } finally {
      useAppearanceStore.setState({ dark: false })
    }
  })

  it('cuts the light’s beam at the frame and draws a wider, lighter fan beyond it, from its edges at 60° each side', () => {
    rig()
    render(<PlanOverlay />)
    const beam = screen.getByTestId('beam-l')
    expect(beam.getAttribute('data-cut')).toBe('f')
    // The wedge reaches the frame (1.5 m, 150 px from the light), not the usual 80 px.
    const [apex, left] = pathPoints(beam.getAttribute('d')!)
    expect(Math.hypot(left!.x - apex!.x, left!.y - apex!.y)).toBeCloseTo(150, 6)
    const fan = screen.getByTestId('fan-l')
    expect(Number(fan.getAttribute('fill-opacity'))).toBeLessThan(Number(beam.getAttribute('fill-opacity')))
    const pts = fan.getAttribute('points')!.split(' ').map((p) => p.split(',').map(Number) as [number, number])
    const a = planToScreen(VIEW, RECT, { x: -0.61, z: 1.5 })
    expect(pts[0]![0]).toBeCloseTo(a.x, 6)
    expect(pts[0]![1]).toBeCloseTo(a.y, 6)
    // Beyond the frame: on the far side from the light (north, up the screen).
    for (const p of pts.slice(2)) expect(p[1]).toBeLessThan(a.y)
  })

  it('a frame off to the side of the beam leaves it whole, with no fan', () => {
    rig([4, 1, 1.5])
    render(<PlanOverlay />)
    expect(screen.getByTestId('beam-l').getAttribute('data-cut')).toBeNull()
    expect(screen.queryByTestId('fan-l')).toBeNull()
  })
})

describe('PlanOverlay: tilted panels (review I1)', () => {
  it('a tilted frame shows its footprint’s outline (no fill) around its line; an upright one shows the line alone', () => {
    S().apply((d) => addNode(d, { ...createFrame('Diffusion frame 1'), id: 'f' }))
    const g = place('f', [0, 1.5, 0])
    g.rotation.x = -Math.PI / 4 // faces 45 degrees down
    g.updateMatrixWorld(true)
    const { unmount } = render(<PlanOverlay />)
    const outline = screen.getByTestId('panel-outline-f')
    expect(outline.getAttribute('fill')).toBe('none')
    const pts = outline.getAttribute('points')!.split(' ').map((p) => p.split(',').map(Number) as [number, number])
    expect(pts).toHaveLength(4)
    // 1.22 m wide across, 1.22 x cos 45 deep along z.
    const ys = pts.map((p) => p[1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(122 * Math.SQRT1_2, 4)
    unmount()
    g.rotation.x = 0
    g.updateMatrixWorld(true)
    render(<PlanOverlay />)
    expect(screen.queryByTestId('panel-outline-f')).toBeNull()
  })
})

describe('PlanOverlay: a light aimed down through a frame (review M7)', () => {
  it('draws its beam cut at the frame: the circle the cone makes at the frame’s height, marked cut', () => {
    S().apply((d) => {
      addNode(d, { ...createLight('spot', 'Top'), id: 'l', coneDeg: 30 })
      addNode(d, { ...createFrame('Diffusion frame 1'), id: 'f' })
    })
    const l = place('l', [0, 3, 0])
    l.rotation.x = -Math.PI / 2 // straight down
    l.updateMatrixWorld(true)
    const f = place('f', [0, 1.5, 0])
    f.rotation.x = -Math.PI / 2 // lying flat, facing up at it
    f.updateMatrixWorld(true)
    render(<PlanOverlay />)
    const beam = screen.getByTestId('beam-l')
    expect(beam.getAttribute('data-cut')).toBe('f')
    expect(Number(beam.getAttribute('r'))).toBeCloseTo((1.5 * Math.tan((15 * Math.PI) / 180)) / 0.01, 6)
  })
})

describe('the inset (M3 Task 6, review M5)', () => {
  it('follows the live views without a plan frame: a hole where the camera view is the inset over the plan, none once it is not', () => {
    render(<PlanOverlay />)
    const svg = () => screen.getByTestId('plan-overlay')
    expect(svg().style.clipPath).toBe('')
    const corner = { x: 16, y: 404, width: 240, height: 180 }
    act(() => setLiveViews({ device: { editor: RECT, camera: corner, gate: null, legend: null, arrangement: 'inset', inset: 'camera' }, css: { editor: RECT, camera: corner, gate: null, legend: null }, arrangement: 'inset', inset: 'camera', pixelRatio: 1 }))
    expect(svg().style.clipPath).toContain('evenodd')
    expect(svg().style.clipPath).toContain('16px 404px')
    act(() => setLiveViews({ device: { editor: RECT, camera: null, gate: null, legend: null, arrangement: 'single' }, css: { editor: RECT, camera: null, gate: null, legend: null }, arrangement: 'single', pixelRatio: 1 }))
    expect(svg().style.clipPath).toBe('')
  })
})

describe('PlanOverlay: labels never print over each other (plan-labels design, UX review m9)', () => {
  /** Every label drawn (names and angles), as the boxes they cover. */
  const drawnLabels = () =>
    [...document.querySelectorAll('[data-testid="plan-overlay"] text[data-label]')].map((t) => ({
      text: t.textContent!,
      box: labelBox({ x: Number(t.getAttribute('x')), y: Number(t.getAttribute('y')), anchor: t.getAttribute('text-anchor') as 'start' | 'middle' | 'end' }, t.textContent!),
    }))
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  it('four cameras side by side: no two labels overlap, and the selected camera’s name is drawn', () => {
    for (const i of [1, 2, 3, 4]) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i}`), id: `c${i}` }))
    for (const i of [1, 2, 3, 4]) place(`c${i}`, [0, 1.6, i * 0.12])
    act(() => E().select('c3'))
    render(<PlanOverlay />)
    const labels = drawnLabels()
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) expect(overlaps(labels[i]!.box, labels[j]!.box), `${labels[i]!.text} / ${labels[j]!.text}`).toBe(false)
    expect(labels.map((l) => l.text)).toContain('Camera 3')
  })

  it('two lights on one spot: the selected one’s name keeps its usual side, the other’s moves', () => {
    S().apply((d) => addNode(d, { ...createLight('point', 'Fresnel spot 1'), id: 'a' }))
    S().apply((d) => addNode(d, { ...createLight('point', 'Large soft box 1'), id: 'b' }))
    place('a', [0, 2, 0])
    place('b', [0, 2, 0.05])
    act(() => E().select('b'))
    render(<PlanOverlay />)
    expect(screen.getByText('Large soft box 1').getAttribute('text-anchor')).toBe('start')
    // The other light's name is not left out: its other side is free.
    expect(screen.getByText('Fresnel spot 1').getAttribute('text-anchor')).toBe('end')
  })

  it('a name stays inside the plan: near its left edge, with its right taken, it goes below, not off the edge to the left', () => {
    S().apply((d) => addNode(d, { ...createLight('point', 'Fresnel 1'), id: 'a' }))
    S().apply((d) => addNode(d, { ...createLight('point', 'Fresnel 2'), id: 'b' }))
    // Drawn at x 40: a name to the left would start off the plan.
    place('a', [-3.6, 2, 0])
    place('b', [-3.6, 2, 0.1])
    render(<PlanOverlay />)
    const name = screen.getByText('Fresnel 2')
    expect(name.getAttribute('text-anchor')).toBe('middle')
    expect(labelBox({ x: Number(name.getAttribute('x')), y: Number(name.getAttribute('y')), anchor: 'middle' }, 'Fresnel 2').x).toBeGreaterThanOrEqual(0)
  })

  it('a name keeps out of the camera inset’s hole, and off its own beam: a spot facing right beside it writes its name above it', () => {
    const corner = { x: 16, y: 404, width: 240, height: 180 }
    setLiveViews({ device: { editor: RECT, camera: corner, gate: null, legend: null, arrangement: 'inset', inset: 'camera' }, css: { editor: RECT, camera: corner, gate: null, legend: null }, arrangement: 'inset', inset: 'camera', pixelRatio: 1 })
    S().apply((d) => addNode(d, { ...createLight('spot', 'Fresnel 1'), id: 'l' }))
    // Drawn at (290, 420), facing east: its name would usually go left, into the hole; right is its beam (old minor F1).
    place('l', [-1.1, 2, 1.2], -Math.PI / 2)
    render(<PlanOverlay />)
    const name = screen.getByText('Fresnel 1')
    expect(name.getAttribute('text-anchor')).toBe('middle')
    expect(Number(name.getAttribute('y'))).toBeLessThan(420)
  })

  it('an object wholly under the drawer: every place runs past the plan in view, so its name keeps its usual side (rule 2)', () => {
    S().apply((d) => addNode(d, { ...createLight('point', 'Fresnel 1'), id: 'l' }))
    place('l', [3, 2, 0])
    render(<PlanOverlay visible={(r) => ({ ...r, width: r.width - 300 })} />)
    expect(screen.getByText('Fresnel 1').getAttribute('text-anchor')).toBe('start')
  })

  it('during a drag a name stays on the side it took while that is free; after it, it goes back to its first free place (old minor F1)', () => {
    S().apply((d) => addNode(d, { ...createLight('point', 'Key light'), id: 'a' }))
    S().apply((d) => addNode(d, { ...createLight('point', 'Fill'), id: 'b' }))
    place('a', [0, 2, 0])
    const b = place('b', [0.5, 2, 0])
    setPlanDragging('b')
    try {
      const { rerender } = render(<PlanOverlay />)
      // Fill's symbol, half a metre to the right, takes Key light's right side: its name goes left.
      expect(screen.getByText('Key light').getAttribute('text-anchor')).toBe('end')
      b.position.set(0.5, 2, 3)
      b.updateMatrixWorld(true)
      rerender(<PlanOverlay />)
      expect(screen.getByText('Key light').getAttribute('text-anchor')).toBe('end')
      setPlanDragging(null)
      rerender(<PlanOverlay />)
      // Not left out of its preferred place for good (round F review).
      expect(screen.getByText('Key light').getAttribute('text-anchor')).toBe('start')
    } finally {
      setPlanDragging(null)
    }
  })

  it('angles say what they are: a light’s beam, a camera’s view', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Spot'), id: 'l', coneDeg: 30 }))
    S().apply((d) => addNode(d, { ...createCamera('Cam'), id: 'c', focalLength: 50 }))
    place('l', [-2, 2, -2], -Math.PI / 2)
    place('c', [2, 1.6, 2], -Math.PI / 2)
    render(<PlanOverlay />)
    expect(screen.getByTestId('beam-angle-l').textContent).toBe('30° beam')
    expect(screen.getByTestId('fov-angle-c').textContent).toBe('40° view')
  })

  it('crowded angles: an unselected light’s is left out, the selected one’s is kept', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key'), id: 'a' }))
    S().apply((d) => addNode(d, { ...createLight('spot', 'Fill'), id: 'b' }))
    place('a', [0, 2, 0], -Math.PI / 2)
    place('b', [0, 2, 0], -Math.PI / 2)
    act(() => E().select('b'))
    render(<PlanOverlay />)
    expect(screen.getByTestId('beam-angle-b')).toBeInTheDocument()
    expect(screen.queryByTestId('beam-angle-a')).toBeNull()
  })
})

describe('objects in the plan can be found by name (UX review p4)', () => {
  const boxMesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  const centreOf = (el: HTMLElement) => ({ x: parseFloat(el.style.left) + parseFloat(el.style.width) / 2, y: parseFloat(el.style.top) + parseFloat(el.style.height) / 2 })

  it('a named button over each shown object, at the middle of its footprint; activating it selects it', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'p' }))
    S().apply((d) => addNode(d, { ...createLight('spot', 'Fresnel spot 1'), id: 'l' }))
    const mesh = boxMesh()
    mesh.position.set(0.5, 0, 0) // the footprint's middle is 0.5 m east of the object's origin
    place('p', [1, 0, 2], 0, mesh)
    place('l', [-1, 2, -1])
    render(<PlanOverlay />)
    const box = screen.getByRole('button', { name: 'Box 1' })
    const light = screen.getByRole('button', { name: 'Fresnel spot 1' })
    const at = planToScreen(VIEW, RECT, { x: 1.5, z: 2 })
    expect(centreOf(box).x).toBeCloseTo(at.x, 3)
    expect(centreOf(box).y).toBeCloseTo(at.y, 3)
    const l = planToScreen(VIEW, RECT, { x: -1, z: -1 })
    expect(centreOf(light).x).toBeCloseTo(l.x, 3)
    expect(centreOf(light).y).toBeCloseTo(l.y, 3)
    expect(box).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(box)
    expect(E().selectedId).toBe('p')
    expect(screen.getByRole('button', { name: 'Box 1' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('objects that share a name are told apart: "Box, 1 of 2" and "Box, 2 of 2" in scene order; a unique name stays as it is (deferred-minors B2)', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'a' }))
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'b' }))
    S().apply((d) => addNode(d, { ...createProp('box', 'Table'), id: 't' }))
    place('a', [-1, 0, 0], 0, boxMesh())
    place('b', [1, 0, 0], 0, boxMesh())
    place('t', [0, 0, 1], 0, boxMesh())
    render(<PlanOverlay />)
    fireEvent.click(screen.getByRole('button', { name: 'Box, 2 of 2' }))
    expect(E().selectedId).toBe('b')
    expect(screen.getByRole('button', { name: 'Box, 1 of 2' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Table' })).toBeInTheDocument()
  })

  it('numbers shared names in the scene’s order (the Objects list’s), which a delete and its undo keep (B2 review)', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'a' }))
    S().apply((d) => addNode(d, { ...createProp('box', 'Box'), id: 'b' }))
    S().apply((d) => removeNode(d, 'a'))
    S().undo()
    // The undo puts 'a' back at the end of the nodes' keys, but first in the scene's order.
    expect(Object.keys(S().doc.nodes).indexOf('a')).toBeGreaterThan(Object.keys(S().doc.nodes).indexOf('b'))
    place('a', [-1, 0, 0], 0, boxMesh())
    place('b', [1, 0, 0], 0, boxMesh())
    render(<PlanOverlay />)
    fireEvent.click(screen.getByRole('button', { name: 'Box, 1 of 2' }))
    expect(E().selectedId).toBe('a')
  })

  it('none for a hidden object, one outside the plan in view, or while drawing walls', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Hidden box'), id: 'h' }))
    S().apply((d) => addNode(d, { ...createProp('box', 'Far box'), id: 'f' }))
    S().apply((d) => addNode(d, { ...createProp('box', 'Near box'), id: 'n' }))
    place('h', [0, 0, 0], 0, boxMesh()).visible = false
    place('f', [0, 0, 2.5], 0, boxMesh()) // 250 px below the centre: under a drawer covering the lower half
    place('n', [0, 0, 0], 0, boxMesh())
    const { unmount } = render(<PlanOverlay visible={(r) => ({ ...r, height: r.height / 2 })} />)
    expect(screen.queryByRole('button', { name: 'Hidden box' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Far box' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Near box' })).toBeInTheDocument()
    unmount()
    act(() => E().setWallMode(true))
    render(<PlanOverlay />)
    expect(screen.queryByRole('button', { name: 'Near box' })).toBeNull()
  })
})

describe('a named button keeps its place for whoever is on it (p4 review fixes)', () => {
  it('the selected object’s button stays when the drawer covers it, and a focused one stays when it leaves the plan in view', () => {
    S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'p' }))
    S().apply((d) => addNode(d, { ...createProp('box', 'Box 2'), id: 'q' }))
    place('p', [0, 0, 2.5], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))) // in the lower half
    place('q', [0, 0, 2.6], 0, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    const half = (r: typeof RECT) => ({ ...r, height: r.height / 2 })
    const { rerender } = render(<PlanOverlay />)
    const one = screen.getByRole('button', { name: 'Box 1' })
    one.focus()
    fireEvent.click(one)
    rerender(<PlanOverlay visible={half} />) // the drawer opens over the lower half
    expect(screen.getByRole('button', { name: 'Box 1' })).toBe(document.activeElement)
    // Box 2: focused (not selected) while in view, then the drawer and bars cover it: still there, still focused.
    rerender(<PlanOverlay />)
    const two = screen.getByRole('button', { name: 'Box 2' })
    act(() => two.focus())
    rerender(<PlanOverlay visible={(r) => ({ ...r, height: r.height / 4 })} />)
    expect(screen.getByRole('button', { name: 'Box 2' })).toBe(document.activeElement)
    act(() => two.blur())
    rerender(<PlanOverlay visible={(r) => ({ ...r, height: r.height / 3 })} />)
    expect(screen.queryByRole('button', { name: 'Box 2' })).toBeNull()
  })
})
