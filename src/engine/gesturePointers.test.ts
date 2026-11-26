// @vitest-environment jsdom
import * as THREE from 'three'
import { OrbitControls, TransformControls } from 'three-stdlib'
import { gestureElement } from './gesturePointers'
import { orientPlaneBeforePress } from './gizmoPress'

/** A pointer event as the browser sends it (a move has button -1; jsdom's PointerEvent leaves the page coordinates at 0). */
function pointer(type: string, id: number, x: number, y: number, opts: { primary?: boolean; kind?: string } = {}): PointerEvent {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: opts.kind ?? 'touch', isPrimary: opts.primary ?? id === 1, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 })
  Object.defineProperty(e, 'pageX', { value: x })
  Object.defineProperty(e, 'pageY', { value: y })
  return e
}

/** A canvas-like element in the document, 800 by 600, and a toolbar button elsewhere on the page. */
function page() {
  document.body.innerHTML = ''
  const canvas = document.createElement('div')
  Object.defineProperty(canvas, 'clientWidth', { value: 800 })
  Object.defineProperty(canvas, 'clientHeight', { value: 600 })
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) })
  canvas.releasePointerCapture = () => {}
  const button = document.createElement('button')
  document.body.append(canvas, button)
  return { canvas, button }
}

describe('the gizmo (TransformControls) follows only the pointer that started its drag', () => {
  type Internals = { getPointer: (e: PointerEvent) => { x: number; y: number; button: number }; dragging: boolean; axis: string | null }

  /** The gizmo on a box at the origin, its X handle under the press, as gizmoPress.test.ts sets it up. */
  function setup() {
    const { canvas, button } = page()
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
    camera.position.set(3, 2.5, 5)
    camera.lookAt(0, 0, 0)
    const box = new THREE.Object3D()
    scene.add(box)
    const gesture = gestureElement(canvas, 'single')
    const controls = new TransformControls(camera, gesture.element)
    scene.add(controls)
    controls.attach(box)
    orientPlaneBeforePress(controls)
    const internals = controls as unknown as Internals
    // The pointer in normalized device coordinates, from the page position (jsdom has no layout).
    internals.getPointer = (e) => ({ x: (e.clientX / 800) * 2 - 1, y: -(e.clientY / 600) * 2 + 1, button: e.button })
    scene.updateMatrixWorld()
    // The X handle's page position: a point along +X that picks the X handle.
    const raycaster = new THREE.Raycaster()
    let at: { x: number; y: number } | null = null
    for (let i = 20; i <= 120 && !at; i++) {
      const ndc = new THREE.Vector3(i / 100, 0, 0).project(camera)
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera)
      const hit = raycaster.intersectObject((controls as unknown as { gizmo: { picker: { translate: THREE.Object3D } } }).gizmo.picker.translate, true).find((h) => h.object.visible)
      if (hit?.object.name === 'X') at = { x: ((ndc.x + 1) / 2) * 800, y: ((1 - ndc.y) / 2) * 600 }
    }
    if (!at) throw new Error('no X handle')
    const ups: number[] = []
    ;(controls as unknown as THREE.EventDispatcher<{ mouseUp: object }>).addEventListener('mouseUp', () => ups.push(box.position.x))
    return { canvas, button, controls, internals, box, at, ups, frame: () => scene.updateMatrixWorld(), gesture }
  }

  it('a release of another pointer (a finger on the toolbar) neither ends nor commits the drag; the first finger\'s release does', () => {
    const { canvas, button, internals, box, at, ups, frame } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    expect(internals.dragging).toBe(true)
    expect(internals.axis).toBe('X')
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 40, at.y))
    frame()
    const midway = box.position.x
    expect(midway).toBeGreaterThan(0)
    // A second finger taps a toolbar button: its press and release go to the button, then bubble to the document.
    button.dispatchEvent(pointer('pointerdown', 2, 900, 20))
    button.dispatchEvent(pointer('pointerup', 2, 900, 20))
    expect(internals.dragging).toBe(true)
    expect(ups).toEqual([])
    // The first finger carries on and the drag follows it.
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 80, at.y))
    frame()
    expect(box.position.x).toBeGreaterThan(midway)
    const end = box.position.x
    canvas.dispatchEvent(pointer('pointerup', 1, at.x + 80, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toEqual([end])
  })

  it('a move of another pointer does not move the object', () => {
    const { canvas, button, box, at, frame } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 40, at.y))
    frame()
    const x = box.position.x
    button.dispatchEvent(pointer('pointerdown', 2, 700, 500))
    button.dispatchEvent(pointer('pointermove', 2, 10, 10))
    frame()
    expect(box.position.x).toBe(x)
    canvas.dispatchEvent(pointer('pointerup', 1, at.x + 40, at.y))
  })

  it('a second finger pressed in the editor view during a drag is ignored by the gizmo, and its release does not end the drag', () => {
    const { canvas, internals, ups, at } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointerdown', 2, 100, 100))
    canvas.dispatchEvent(pointer('pointerup', 2, 100, 100))
    expect(internals.dragging).toBe(true)
    expect(ups).toEqual([])
    canvas.dispatchEvent(pointer('pointerup', 1, at.x, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toHaveLength(1)
  })

  it('a release lost with the window (no pointerup ever came) does not lock the gizmo: the next primary press drags', () => {
    const { canvas, internals, at } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    // Pointer 1's release is lost; the drag is ended some other way (three-stdlib has no cancel listener: end it as a release would).
    ;(internals as unknown as { pointerUp: (p: { x: number; y: number; button: number }) => void }).pointerUp({ x: 0, y: 0, button: 0 })
    canvas.dispatchEvent(pointer('pointerdown', 5, at.x, at.y, { primary: true }))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 5, at.x, at.y, { primary: true }))
    expect(internals.dragging).toBe(false)
  })

  it('a mouse drag still works, and the mouse hovering (no press) still highlights handles', () => {
    const { canvas, internals, at, ups } = setup()
    canvas.dispatchEvent(pointer('pointermove', 1, at.x, at.y, { kind: 'mouse' }))
    expect(internals.axis).toBe('X')
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y, { kind: 'mouse' }))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 1, at.x, at.y, { kind: 'mouse' }))
    expect(ups).toHaveLength(1)
  })
})

describe('the orbit (OrbitControls) follows only the pointers it is tracking', () => {
  function setup() {
    const { canvas, button } = page()
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
    camera.position.set(0, 2, 6)
    const gesture = gestureElement(canvas, 'multi')
    const controls = new OrbitControls(camera)
    controls.connect(gesture.element)
    controls.update()
    const pose = () => camera.position.clone()
    return { canvas, button, camera, controls, pose }
  }

  it('a move of another pointer during a one-finger orbit does not make the view jump', () => {
    const { canvas, button, controls, pose } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    canvas.dispatchEvent(pointer('pointermove', 1, 420, 300))
    controls.update()
    const before = pose()
    button.dispatchEvent(pointer('pointerdown', 2, 900, 20))
    button.dispatchEvent(pointer('pointermove', 2, 10, 590))
    controls.update()
    expect(pose().distanceTo(before)).toBe(0)
    canvas.dispatchEvent(pointer('pointerup', 1, 420, 300))
  })

  it('a release of another pointer does not end the orbit: the finger still down goes on orbiting', () => {
    const { canvas, button, controls, pose } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    canvas.dispatchEvent(pointer('pointermove', 1, 420, 300))
    controls.update()
    button.dispatchEvent(pointer('pointerdown', 2, 900, 20))
    button.dispatchEvent(pointer('pointerup', 2, 900, 20))
    const before = pose()
    canvas.dispatchEvent(pointer('pointermove', 1, 480, 300))
    controls.update()
    expect(pose().distanceTo(before)).toBeGreaterThan(0.1)
    canvas.dispatchEvent(pointer('pointerup', 1, 480, 300))
  })

  it('its own two-finger pinch still dollies (both fingers went down on the element)', () => {
    const { canvas, camera, controls } = setup()
    const distance = () => camera.position.length()
    canvas.dispatchEvent(pointer('pointerdown', 1, 300, 300))
    canvas.dispatchEvent(pointer('pointerdown', 2, 500, 300, { primary: false }))
    const before = distance()
    canvas.dispatchEvent(pointer('pointermove', 1, 200, 300))
    canvas.dispatchEvent(pointer('pointermove', 2, 600, 300, { primary: false }))
    controls.update()
    expect(distance()).toBeLessThan(before - 0.5)
    canvas.dispatchEvent(pointer('pointerup', 2, 600, 300, { primary: false }))
    canvas.dispatchEvent(pointer('pointerup', 1, 200, 300))
  })
})
