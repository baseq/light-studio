// @vitest-environment jsdom
import * as THREE from 'three'
import { TransformControls } from 'three-stdlib'
import { grabNearMiss, orientPlaneBeforePress } from './gizmoPress'

type Pointer = { x: number; y: number; button: number }
/** The parts of three-stdlib's TransformControls this test reads or drives (private in its typings). */
type Internals = { getPointer: (e: unknown) => Pointer; onPointerDown: (e: unknown) => void; onPointerUp: (e: unknown) => void; pointStart: THREE.Vector3; gizmo: { picker: Record<string, THREE.Object3D> } }

/** A box at the origin under a camera looking down at it from the side, with the gizmo attached and one frame's matrix update done. */
function setup() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 100)
  camera.position.set(3, 2.5, 5)
  camera.lookAt(0, 0, 0)
  const box = new THREE.Object3D()
  scene.add(box)
  const controls = new TransformControls(camera, document.createElement('div'))
  scene.add(controls)
  controls.attach(box)
  const internals = controls as unknown as Internals
  // The press lands where the test says, in normalized device coordinates (jsdom has no layout to measure).
  let pointer: Pointer = { x: 0, y: 0, button: 0 }
  internals.getPointer = () => pointer
  // What a rendered frame does to the gizmo: its matrices, and the drag plane's orientation, for the state at that moment.
  const frame = () => scene.updateMatrixWorld()
  frame()
  /** NDC of the middle of the run of world points origin + t * dir that pick `handle`. */
  const onHandle = (dir: THREE.Vector3, handle: string): { ndc: THREE.Vector2; world: THREE.Vector3 } => {
    const raycaster = new THREE.Raycaster()
    const hits: number[] = []
    for (let i = 1; i <= 400; i++) {
      const ndc = dir.clone().multiplyScalar(i / 100).project(camera)
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera)
      if (raycaster.intersectObject(internals.gizmo.picker.translate!, true).find((h) => h.object.visible)?.object.name === handle) hits.push(i / 100)
    }
    const t = hits[Math.floor(hits.length / 2)]
    if (t === undefined) throw new Error(`no ${handle} handle`)
    const world = dir.clone().multiplyScalar(t)
    const ndc = world.clone().project(camera)
    return { ndc: new THREE.Vector2(ndc.x, ndc.y), world }
  }
  /** A touch press: no hover before it, so the handle is picked by the press itself. */
  const touchDown = (ndc: THREE.Vector2) => {
    pointer = { x: ndc.x, y: ndc.y, button: 0 }
    internals.onPointerDown({ pointerType: 'touch', button: 0 })
  }
  const up = () => {
    internals.onPointerUp({ pointerType: 'touch', button: 0 })
    frame()
  }
  return { controls, internals, onHandle, touchDown, up, frame }
}

describe('orientPlaneBeforePress', () => {
  it('starts the first touch drag after attaching on the pressed handle: the start point lies on its axis', () => {
    const { controls, internals, onHandle, touchDown } = setup()
    orientPlaneBeforePress(controls)
    const x = onHandle(new THREE.Vector3(1, 0, 0), 'X')
    touchDown(x.ndc)
    expect((controls as unknown as { axis: string | null }).axis).toBe('X')
    expect(internals.pointStart.x).toBeCloseTo(x.world.x, 6)
    expect(internals.pointStart.y).toBeCloseTo(0, 6)
    expect(internals.pointStart.z).toBeCloseTo(0, 6)
  })

  it('starts a touch drag of another handle on that handle, after a drag left the plane oriented for the previous one', () => {
    const { controls, internals, onHandle, touchDown, up, frame } = setup()
    orientPlaneBeforePress(controls)
    touchDown(onHandle(new THREE.Vector3(1, 0, 0), 'X').ndc)
    frame() // a frame during the X drag: the plane is oriented for X, and stays so once the drag ends (three-stdlib keeps it for no axis)
    up()
    const z = onHandle(new THREE.Vector3(0, 0, 1), 'Z')
    touchDown(z.ndc)
    expect((controls as unknown as { axis: string | null }).axis).toBe('Z')
    expect(internals.pointStart.x).toBeCloseTo(0, 6)
    expect(internals.pointStart.y).toBeCloseTo(0, 6)
    expect(internals.pointStart.z).toBeCloseTo(z.world.z, 6)
  })

  it('is applied once however often it is called', () => {
    const { controls } = setup()
    const update = vi.spyOn(controls, 'updateMatrixWorld')
    orientPlaneBeforePress(controls)
    orientPlaneBeforePress(controls)
    ;(controls as unknown as { pointerDown: (p: Pointer) => void }).pointerDown({ x: 0, y: 0, button: 0 })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('without it, three-stdlib starts that first touch drag off the axis (the bug this guards against)', () => {
    const { internals, onHandle, touchDown } = setup()
    touchDown(onHandle(new THREE.Vector3(1, 0, 0), 'X').ndc)
    expect(Math.hypot(internals.pointStart.y, internals.pointStart.z)).toBeGreaterThan(0.05)
  })
})

describe('grabNearMiss', () => {
  /** The view is 600 by 400 CSS px (the camera's aspect); presses are given in its pixels, and three gets them moved by the grab offset. */
  const W = 600
  const H = 400
  type Press = { clientX: number; clientY: number; button: number; pointerType: string; isPrimary?: boolean }
  function setupNearMiss(radiusPx = 24) {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100)
    camera.position.set(3, 2.5, 5)
    camera.lookAt(0, 0, 0)
    const box = new THREE.Object3D()
    scene.add(box)
    const controls = new TransformControls(camera, document.createElement('div'))
    scene.add(controls)
    controls.attach(box)
    const c = controls as unknown as Internals & { axis: string | null; dragging: boolean; pointerMove: (p: Pointer) => void }
    const offset = { dx: 0, dy: 0 }
    const given: Pointer[] = []
    c.getPointer = (e: unknown) => {
      const p = e as Press
      const pointer = { x: ((p.clientX + offset.dx) / W) * 2 - 1, y: -((p.clientY + offset.dy) / H) * 2 + 1, button: p.button }
      given.push(pointer)
      return pointer
    }
    scene.updateMatrixWorld()
    orientPlaneBeforePress(controls)
    const onOtherButton = vi.fn()
    grabNearMiss(controls, { offset, radiusPx: (type) => (type === 'mouse' ? 10 : radiusPx), onOtherButton })
    const toPx = (w: THREE.Vector3) => {
      const n = w.clone().project(camera)
      return { x: ((n.x + 1) / 2) * W, y: ((1 - n.y) / 2) * H }
    }
    const raycaster = new THREE.Raycaster()
    const pickAt = (px: { x: number; y: number }) => {
      raycaster.setFromCamera(new THREE.Vector2((px.x / W) * 2 - 1, -(px.y / H) * 2 + 1), camera)
      return raycaster.intersectObject(c.gizmo.picker.translate!, true).find((h) => h.object.visible)?.object.name ?? null
    }
    /** The page point `px` pixels beyond the X arrow's grab area, past its tip along the arrow's on-screen direction. */
    const pastXTip = (px: number) => {
      const o = toPx(new THREE.Vector3())
      const a = toPx(new THREE.Vector3(1, 0, 0))
      const len = Math.hypot(a.x - o.x, a.y - o.y)
      const dir = { x: (a.x - o.x) / len, y: (a.y - o.y) / len }
      // Half a metre out is on the arrow (the gizmo's own unit is about 0.8 m here); step out to where it stops picking.
      let s = len / 2
      if (pickAt({ x: o.x + dir.x * s, y: o.y + dir.y * s }) !== 'X') throw new Error('not on the X arrow')
      while (pickAt({ x: o.x + dir.x * s, y: o.y + dir.y * s }) === 'X') s += 0.25
      if (pickAt({ x: o.x + dir.x * s, y: o.y + dir.y * s }) !== null) throw new Error('something else past the X tip')
      return { x: o.x + dir.x * (s + px), y: o.y + dir.y * (s + px) }
    }
    const down = (p: { x: number; y: number }, extra: Partial<Press> = {}) =>
      c.onPointerDown({ clientX: p.x, clientY: p.y, button: 0, pointerType: 'touch', isPrimary: true, ...extra })
    const up = (p: { x: number; y: number }) => c.onPointerUp({ clientX: p.x, clientY: p.y, button: 0, pointerType: 'touch' })
    return { c, offset, given, pickAt, pastXTip, down, up, onOtherButton }
  }

  it('a right press on a handle, or as near it as a left press that would grab it, is told of and starts no drag; one away from it is not (a hold there deselects)', () => {
    const { c, offset, pastXTip, down, onOtherButton } = setupNearMiss()
    const right = { button: 2, pointerType: 'mouse' }
    down(pastXTip(-4), right)
    expect(onOtherButton).toHaveBeenCalledTimes(1)
    down(pastXTip(6), right)
    expect(onOtherButton).toHaveBeenCalledTimes(2)
    // Looking for a handle near it leaves no trace.
    expect(c.axis).toBeNull()
    expect(offset).toEqual({ dx: 0, dy: 0 })
    expect(c.dragging).toBe(false)
    down(pastXTip(40), right)
    down(pastXTip(-4), { pointerType: 'mouse' })
    expect(onOtherButton).toHaveBeenCalledTimes(2)
    expect(c.dragging).toBe(true)
  })

  it('a touch press just beyond the X arrow grabs it, and three is given the pointer moved onto it', () => {
    const { c, offset, given, pickAt, pastXTip, down } = setupNearMiss()
    const p = pastXTip(12)
    expect(pickAt(p)).toBeNull()
    down(p)
    expect(c.axis).toBe('X')
    expect(c.dragging).toBe(true)
    expect(Math.hypot(offset.dx, offset.dy)).toBeGreaterThan(0)
    expect(Math.hypot(offset.dx, offset.dy)).toBeLessThanOrEqual(24 + 1e-9)
    // The last pointer given to three (the press it started the drag with) is on the handle.
    const last = given[given.length - 1]!
    expect(pickAt({ x: ((last.x + 1) / 2) * W, y: ((1 - last.y) / 2) * H })).toBe('X')
  })

  it('keeps the offset for the rest of the drag, and drops it when the drag ends', () => {
    const { c, offset, given, pastXTip, down, up } = setupNearMiss()
    const p = pastXTip(12)
    down(p)
    const grabbed = { ...offset }
    c.pointerMove(c.getPointer({ clientX: p.x + 30, clientY: p.y, button: -1, pointerType: 'touch' }))
    expect(given[given.length - 1]!.x).toBeCloseTo(((p.x + 30 + grabbed.dx) / W) * 2 - 1, 9)
    up({ x: p.x + 30, y: p.y })
    expect(c.dragging).toBe(false)
    expect(offset).toEqual({ dx: 0, dy: 0 })
  })

  it('takes the nearest handle: a press on a handle keeps no offset', () => {
    const { c, offset, pastXTip, down } = setupNearMiss()
    down(pastXTip(-3))
    expect(c.axis).toBe('X')
    expect(offset).toEqual({ dx: 0, dy: 0 })
  })

  it('a press beyond the radius grabs nothing, and leaves no offset', () => {
    const { c, offset, given, pastXTip, down } = setupNearMiss()
    const p = pastXTip(40)
    down(p)
    expect(c.axis).toBeNull()
    expect(c.dragging).toBe(false)
    expect(offset).toEqual({ dx: 0, dy: 0 })
    // The last pointer recorded is the press as it was.
    const last = given[given.length - 1]!
    expect(last.x).toBeCloseTo((p.x / W) * 2 - 1, 9)
    expect(last.y).toBeCloseTo(-(p.y / H) * 2 + 1, 9)
  })

  it('a mouse searches its own, smaller radius', () => {
    const { c, pastXTip, down } = setupNearMiss()
    down(pastXTip(16), { pointerType: 'mouse' })
    expect(c.axis).toBeNull()
    const near = setupNearMiss()
    near.down(near.pastXTip(6), { pointerType: 'mouse' })
    expect(near.c.axis).toBe('X')
  })

  it('a second finger (a pinch) near a handle does not grab it', () => {
    const { c, pastXTip, down } = setupNearMiss()
    down(pastXTip(12), { isPrimary: false })
    expect(c.axis).toBeNull()
    expect(c.dragging).toBe(false)
  })
})
