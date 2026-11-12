// @vitest-environment jsdom
import * as THREE from 'three'
import { TransformControls } from 'three-stdlib'
import { orientPlaneBeforePress } from './gizmoPress'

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
