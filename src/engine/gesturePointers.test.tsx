// @vitest-environment jsdom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import * as THREE from 'three'
import { OrbitControls, TransformControls } from 'three-stdlib'
import { dropGesturePointer, gestureElement, useGestureElement } from './gesturePointers'
import { orientPlaneBeforePress } from './gizmoPress'

/** A pointer event as the browser sends it (a move has button -1; jsdom's PointerEvent leaves the page coordinates at 0). */
function pointer(type: string, id: number, x: number, y: number, opts: { primary?: boolean; kind?: string } = {}): PointerEvent {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: opts.kind ?? 'touch', isPrimary: opts.primary ?? id === 1, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1 })
  Object.defineProperty(e, 'pageX', { value: x })
  Object.defineProperty(e, 'pageY', { value: y })
  return e
}

const blurWindow = () => window.dispatchEvent(new Event('blur'))

/** A canvas-like element in the document, 800 by 600, and a toolbar button elsewhere on the page. */
function page() {
  document.body.innerHTML = ''
  const canvas = document.createElement('div')
  Object.defineProperty(canvas, 'clientWidth', { value: 800 })
  Object.defineProperty(canvas, 'clientHeight', { value: 600 })
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) })
  // jsdom has no pointer capture: releasing a pointer that is not captured throws, as browsers do.
  canvas.releasePointerCapture = () => {
    throw new DOMException('not captured', 'NotFoundError')
  }
  canvas.hasPointerCapture = () => false
  const button = document.createElement('button')
  document.body.append(canvas, button)
  return { canvas, button }
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const c of cleanups.splice(0)) c()
})

/** An orbit as EditorOrbitControls makes it: through a stand-in that owns every press the controls took up (they were enabled). */
function orbitOn(canvas: HTMLElement, camera: THREE.PerspectiveCamera) {
  const controls = new OrbitControls(camera)
  const gesture = gestureElement(canvas, { shared: true, tookUp: () => controls.enabled })
  cleanups.push(gesture.attach())
  controls.connect(gesture.element)
  controls.update()
  return controls
}

describe('the gizmo (TransformControls) follows only the pointer whose press started its drag', () => {
  type Internals = { getPointer: (e: PointerEvent) => { x: number; y: number; button: number }; dragging: boolean; axis: string | null }

  /**
   * The gizmo on a box at the origin, as Gizmo.tsx makes it (a stand-in that owns a press only when it started a drag), and the editor's
   * orbit on the same element, switched off while the gizmo drags (as drei does). Returns the X handle's page position.
   */
  function setup() {
    const { canvas, button } = page()
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
    camera.position.set(3, 2.5, 5)
    camera.lookAt(0, 0, 0)
    const box = new THREE.Object3D()
    scene.add(box)
    let controls: TransformControls | null = null
    const gesture = gestureElement(canvas, { shared: false, tookUp: () => (controls as unknown as Internals | null)?.dragging === true })
    cleanups.push(gesture.attach())
    controls = new TransformControls(camera, gesture.element)
    scene.add(controls)
    controls.attach(box)
    orientPlaneBeforePress(controls)
    const orbitCamera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
    orbitCamera.position.set(0, 2, 6)
    const orbit = orbitOn(canvas, orbitCamera)
    ;(controls as unknown as THREE.EventDispatcher<{ 'dragging-changed': { value: boolean } }>).addEventListener('dragging-changed', (e) => (orbit.enabled = !e.value))
    const internals = controls as unknown as Internals
    // The pointer in normalized device coordinates, from the page position (jsdom has no layout).
    internals.getPointer = (e) => ({ x: (e.clientX / 800) * 2 - 1, y: -(e.clientY / 600) * 2 + 1, button: e.button })
    scene.updateMatrixWorld()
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
    return { canvas, button, controls, internals, box, at, ups, orbit, orbitCamera, camera, gesture, frame: () => scene.updateMatrixWorld() }
  }

  it('a release of another pointer (a finger on the toolbar) neither ends nor commits the drag; the first finger\'s release does', () => {
    const { canvas, button, internals, box, at, ups, frame, orbit } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    expect(internals.dragging).toBe(true)
    expect(orbit.enabled).toBe(false)
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 40, at.y))
    frame()
    const midway = box.position.x
    expect(midway).toBeGreaterThan(0)
    button.dispatchEvent(pointer('pointerdown', 2, 900, 20))
    button.dispatchEvent(pointer('pointerup', 2, 900, 20))
    expect(internals.dragging).toBe(true)
    expect(ups).toEqual([])
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 80, at.y))
    frame()
    expect(box.position.x).toBeGreaterThan(midway)
    const end = box.position.x
    canvas.dispatchEvent(pointer('pointerup', 1, at.x + 80, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toEqual([end])
    expect(orbit.enabled).toBe(true)
  })

  it('a control connected to the same element after the gizmo (StrictMode\'s second, discarded instance in development) does not end the drag', () => {
    // The iPad, on the development server: every press on a handle started the drag, then ended it in the same press ("released (dropped
    // or stale)"), and the finger orbited the view instead. React StrictMode runs drei's useMemo twice and keeps the first TransformControls;
    // the second is connected to the same stand-in, after the first, and never disposed. Its press listener took the gizmo's new pointer for
    // a stale one (a primary press with a pointer of its kind still recorded) and released it.
    const { canvas, internals, box, at, ups, frame, camera, gesture } = setup()
    const discarded = new TransformControls(camera, gesture.element)
    cleanups.push(() => discarded.dispose())
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    expect(internals.dragging).toBe(true)
    expect(ups).toEqual([])
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 40, at.y))
    frame()
    expect(box.position.x).toBeGreaterThan(0)
    canvas.dispatchEvent(pointer('pointerup', 1, at.x + 40, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toEqual([box.position.x])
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
    canvas.dispatchEvent(pointer('pointerdown', 2, at.x, at.y, { primary: false }))
    canvas.dispatchEvent(pointer('pointerup', 2, at.x, at.y, { primary: false }))
    expect(internals.dragging).toBe(true)
    expect(ups).toEqual([])
    canvas.dispatchEvent(pointer('pointerup', 1, at.x, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toHaveLength(1)
  })

  it('a release that never comes: the next primary press of that kind ends the stale drag (committed once, orbit back on) and then starts its own', () => {
    const { canvas, internals, at, ups, orbit } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    expect(internals.dragging).toBe(true)
    // Pointer 1's release is lost. The next touch is primary: no other touch can be down.
    canvas.dispatchEvent(pointer('pointerdown', 5, at.x, at.y, { primary: true }))
    expect(ups).toHaveLength(1)
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 5, at.x, at.y, { primary: true }))
    expect(internals.dragging).toBe(false)
    expect(ups).toHaveLength(2)
    expect(orbit.enabled).toBe(true)
  })

  it('a dropped pointer ends the drag (committed once, the orbit back on); its later moves and release do nothing', () => {
    const { canvas, internals, box, at, ups, frame, orbit } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 40, at.y))
    frame()
    const x = box.position.x
    dropGesturePointer(1)
    expect(internals.dragging).toBe(false)
    expect(ups).toEqual([x])
    expect(orbit.enabled).toBe(true)
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 120, at.y))
    frame()
    expect(box.position.x).toBe(x)
    canvas.dispatchEvent(pointer('pointerup', 1, at.x + 120, at.y))
    expect(ups).toEqual([x])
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

  it('the window losing focus mid-drag does not lose the finger: a late release still ends the drag, committed once, the orbit back on', () => {
    const { canvas, internals, at, ups, orbit, box, frame } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 30, at.y))
    blurWindow()
    // The finger is still down (an iPad notification, Slide Over): its moves after the blur still drag.
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 60, at.y))
    frame()
    const x = box.position.x
    canvas.dispatchEvent(pointer('pointerup', 1, at.x + 60, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toEqual([x])
    expect(orbit.enabled).toBe(true)
  })

  it('a cancelled drag (pointercancel: the browser took the touch) ends as a release would: committed once, the orbit back on', () => {
    const { canvas, internals, at, ups, orbit, box, frame } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointermove', 1, at.x + 40, at.y))
    frame()
    const x = box.position.x
    canvas.dispatchEvent(pointer('pointercancel', 1, at.x + 40, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toEqual([x])
    expect(orbit.enabled).toBe(true)
  })

  it('a touch pressed on a handle and cancelled, then a mouse and a pen press on a handle both start drags', () => {
    const { canvas, internals, at, ups } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointercancel', 1, at.x, at.y))
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y, { kind: 'mouse' }))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 1, at.x, at.y, { kind: 'mouse' }))
    expect(internals.dragging).toBe(false)
    canvas.dispatchEvent(pointer('pointerdown', 7, at.x, at.y, { kind: 'pen' }))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 7, at.x, at.y, { kind: 'pen' }))
    expect(ups).toHaveLength(3)
  })

  it('a resting finger that hit no handle owns nothing: a pen then drags a handle, and the finger\'s later release does not end that drag', () => {
    const { canvas, internals, at, ups, box, frame } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, 60, 560)) // a palm on the editor view, far from the gizmo
    expect(internals.dragging).toBe(false)
    canvas.dispatchEvent(pointer('pointerdown', 7, at.x, at.y, { kind: 'pen' }))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointermove', 7, at.x + 40, at.y, { kind: 'pen' }))
    frame()
    expect(box.position.x).toBeGreaterThan(0)
    canvas.dispatchEvent(pointer('pointerup', 1, 60, 560))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 7, at.x + 40, at.y, { kind: 'pen' }))
    expect(internals.dragging).toBe(false)
    expect(ups).toHaveLength(1)
  })

  it('in the other order too: a pen resting off the gizmo, then a finger drags a handle', () => {
    const { canvas, internals, at, ups } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 7, 60, 560, { kind: 'pen' }))
    canvas.dispatchEvent(pointer('pointerdown', 1, at.x, at.y))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 7, 60, 560, { kind: 'pen' }))
    expect(internals.dragging).toBe(true)
    canvas.dispatchEvent(pointer('pointerup', 1, at.x, at.y))
    expect(internals.dragging).toBe(false)
    expect(ups).toHaveLength(1)
  })
})

describe('the orbit (OrbitControls) follows only the pointers it is tracking', () => {
  function setup() {
    const { canvas, button } = page()
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
    camera.position.set(0, 2, 6)
    const controls = orbitOn(canvas, camera)
    const pose = () => camera.position.clone()
    return { canvas, button, camera, controls, pose }
  }

  /** Where a fresh orbit puts the camera for a one-finger drag from x0 to x1 (the reference for "a plain rotate of the expected size"). */
  function plainRotate(x0: number, x1: number): THREE.Vector3 {
    const { canvas, controls, pose } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, x0, 300))
    canvas.dispatchEvent(pointer('pointermove', 1, x1, 300))
    controls.update()
    canvas.dispatchEvent(pointer('pointerup', 1, x1, 300))
    return pose()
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

  it('the window losing focus mid-orbit, then a late release: the next one-finger orbit is a plain rotate of the expected size', () => {
    const expected = plainRotate(400, 460)
    const { canvas, camera, controls, pose } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    blurWindow()
    canvas.dispatchEvent(pointer('pointerup', 1, 400, 300))
    canvas.dispatchEvent(pointer('pointerdown', 2, 400, 300, { primary: true }))
    canvas.dispatchEvent(pointer('pointermove', 2, 460, 300, { primary: true }))
    controls.update()
    canvas.dispatchEvent(pointer('pointerup', 2, 460, 300, { primary: true }))
    expect(pose().distanceTo(expected)).toBeLessThan(1e-9)
    expect(camera.position.length()).toBeCloseTo(expected.length(), 9)
  })

  it('a finger still down after the window lost focus goes on orbiting', () => {
    const { canvas, controls, pose } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    canvas.dispatchEvent(pointer('pointermove', 1, 420, 300))
    controls.update()
    blurWindow()
    const before = pose()
    canvas.dispatchEvent(pointer('pointermove', 1, 480, 300))
    controls.update()
    expect(pose().distanceTo(before)).toBeGreaterThan(0.1)
    canvas.dispatchEvent(pointer('pointerup', 1, 480, 300))
  })

  it('a release that never comes: the next primary touch drops the phantom, and its orbit is a plain rotate', () => {
    const expected = plainRotate(400, 460)
    const { canvas, controls, pose } = setup()
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300)) // its release is lost
    canvas.dispatchEvent(pointer('pointerdown', 2, 400, 300, { primary: true }))
    canvas.dispatchEvent(pointer('pointermove', 2, 460, 300, { primary: true }))
    controls.update()
    canvas.dispatchEvent(pointer('pointerup', 2, 460, 300, { primary: true }))
    expect(pose().distanceTo(expected)).toBeLessThan(1e-9)
  })
})

describe('dropping a held pointer (press-and-hold): `dropGesturePointer`', () => {
  it('ends the orbit the pointer was making: its later moves and release do nothing, and the next finger orbits as usual', () => {
    const reference = (() => {
      const { canvas } = page()
      const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
      camera.position.set(0, 2, 6)
      const controls = orbitOn(canvas, camera)
      canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
      canvas.dispatchEvent(pointer('pointermove', 1, 460, 300))
      controls.update()
      canvas.dispatchEvent(pointer('pointerup', 1, 460, 300))
      return camera.position.clone()
    })()
    const expected = reference
    const { canvas } = page()
    const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100)
    camera.position.set(0, 2, 6)
    const controls = orbitOn(canvas, camera)
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    canvas.dispatchEvent(pointer('pointermove', 1, 406, 300))
    controls.update()
    const held = camera.position.clone()
    dropGesturePointer(1)
    canvas.dispatchEvent(pointer('pointermove', 1, 500, 400))
    controls.update()
    // update() re-derives the position from its angles: equal to rounding.
    expect(camera.position.distanceTo(held)).toBeLessThan(1e-12)
    canvas.dispatchEvent(pointer('pointerup', 1, 500, 400))
    // A fresh orbit from where the camera now is turns by the expected amount (the dropped finger is not counted as a pinch's first).
    camera.position.set(0, 2, 6)
    controls.update()
    canvas.dispatchEvent(pointer('pointerdown', 2, 400, 300, { primary: true }))
    canvas.dispatchEvent(pointer('pointermove', 2, 460, 300, { primary: true }))
    controls.update()
    canvas.dispatchEvent(pointer('pointerup', 2, 460, 300, { primary: true }))
    expect(camera.position.distanceTo(expected)).toBeLessThan(1e-9)
  })

  it("calls the gesture's onDrop with the pointer before its release, and only for a pointer the gesture owns", () => {
    const { canvas } = page()
    const calls: string[] = []
    const controls = new OrbitControls(new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100))
    const gesture = gestureElement(canvas, { shared: true, tookUp: () => controls.enabled, onDrop: (id) => calls.push(`drop ${id}`) })
    cleanups.push(gesture.attach())
    controls.connect(gesture.element)
    controls.addEventListener('end', () => calls.push('end'))
    dropGesturePointer(1)
    expect(calls).toEqual([])
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    dropGesturePointer(1)
    expect(calls).toEqual(['drop 1', 'end'])
    dropGesturePointer(1)
    canvas.dispatchEvent(pointer('pointerup', 1, 400, 300))
    expect(calls).toEqual(['drop 1', 'end'])
  })

  it('does nothing once the stand-in is detached', () => {
    const { canvas } = page()
    const onDrop = vi.fn()
    const controls = new OrbitControls(new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100))
    const gesture = gestureElement(canvas, { shared: true, tookUp: () => controls.enabled, onDrop })
    const detach = gesture.attach()
    controls.connect(gesture.element)
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
    detach()
    dropGesturePointer(1)
    expect(onDrop).not.toHaveBeenCalled()
  })
})

describe('listeners through the stand-in', () => {
  /** Net listeners per target, type and phase, counted from add/remove calls of distinct functions (jsdom cannot list them). */
  function countListeners(...targets: EventTarget[]) {
    const live = new Map<string, Set<unknown>>()
    const key = (t: EventTarget, type: string, o?: boolean | EventListenerOptions) => `${targets.indexOf(t)}:${type}:${typeof o === 'boolean' ? o : !!o?.capture}`
    for (const t of targets) {
      const add = t.addEventListener.bind(t)
      const remove = t.removeEventListener.bind(t)
      t.addEventListener = (type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) => {
        const k = key(t, type, o)
        if (!live.has(k)) live.set(k, new Set())
        live.get(k)!.add(fn)
        add(type, fn, o)
      }
      t.removeEventListener = (type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | EventListenerOptions) => {
        live.get(key(t, type, o))?.delete(fn)
        remove(type, fn, o)
      }
    }
    return () => [...live].map(([k, fns]) => [k, fns.size] as const).filter(([k, n]) => n > 0 && /:(pointer|contextmenu|wheel)/.test(k)).sort()
  }

  it('dispose removes every listener the controls added through it, and a reconnect adds the same set again', () => {
    const { canvas } = page()
    const listeners = countListeners(canvas, document)
    const camera = new THREE.PerspectiveCamera()
    const orbit = new OrbitControls(camera)
    const gesture = gestureElement(canvas, { shared: true, tookUp: () => orbit.enabled })
    orbit.connect(gesture.element)
    canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300)) // the orbit adds its document listeners while a pointer is down
    const connected = listeners()
    expect(connected.length).toBeGreaterThan(0)
    canvas.dispatchEvent(pointer('pointerup', 1, 400, 300))
    orbit.dispose()
    expect(listeners()).toEqual([])
    orbit.connect(gesture.element)
    canvas.dispatchEvent(pointer('pointerdown', 2, 400, 300, { primary: true }))
    expect(listeners()).toEqual(connected)
    canvas.dispatchEvent(pointer('pointerup', 2, 400, 300, { primary: true }))
    orbit.dispose()
    expect(listeners()).toEqual([])
  })

  it('in StrictMode, mount, unmount and mount again leave exactly one release and one cancel listener, and unmount leaves none', () => {
    const { canvas } = page()
    const listeners = countListeners(document, window)
    function Probe() {
      useGestureElement(canvas, true, () => true)
      return null
    }
    const first = render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    )
    const mounted = listeners()
    expect(mounted.map(([k]) => k)).toEqual(['0:pointercancel:true', '0:pointerup:true'])
    expect(mounted.every(([, n]) => n === 1)).toBe(true)
    first.unmount()
    expect(listeners()).toEqual([])
    const again = render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    )
    expect(listeners()).toEqual(mounted)
    again.unmount()
    expect(listeners()).toEqual([])
  })
})
