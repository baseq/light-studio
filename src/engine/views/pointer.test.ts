import * as THREE from 'three'
import type { RootState, RootStore } from '@react-three/fiber'
import { createEditorEvents, editorGizmoPointer, type GizmoPointer } from './pointer'
import { editorPointer, editorRectOnPage, inEditorView, liveViewsOf, setLiveViews } from './viewState'

/** A canvas of 800 by 600 CSS px at (100, 50) on the page, split stacked at pixel ratio 2: camera view on top, editor view below. */
const canvasRect = { left: 100, top: 50, width: 800, height: 600 }
const stacked = () =>
  liveViewsOf({ arrangement: 'stacked', editor: { x: 0, y: 600, width: 1600, height: 600 }, camera: { x: 0, y: 0, width: 1600, height: 600 }, gate: { x: 350, y: 0, width: 900, height: 600 } }, 2)

afterEach(() => setLiveViews(null))

describe('pointer coordinates across the editor view', () => {
  it('before the views are measured, the whole canvas is the editor view', () => {
    expect(editorPointer(100, 50, canvasRect)).toEqual({ x: -1, y: 1 })
    expect(editorPointer(900, 650, canvasRect)).toEqual({ x: 1, y: -1 })
    expect(inEditorView(500, 350, canvasRect)).toBe(true)
  })
  it('in split they span the editor rectangle only; the camera view is outside it', () => {
    setLiveViews(stacked())
    expect(editorPointer(100, 350, canvasRect)).toEqual({ x: -1, y: 1 }) // the editor view's top left corner
    expect(editorPointer(500, 500, canvasRect)).toEqual({ x: 0, y: 0 }) // its centre
    expect(inEditorView(500, 500, canvasRect)).toBe(true)
    expect(inEditorView(500, 200, canvasRect)).toBe(false) // in the camera view
    expect(editorPointer(500, 200, canvasRect)!.y).toBeGreaterThan(1) // beyond it, for a drag that wanders there
  })
  it('in the camera layout there is no editor view at all', () => {
    setLiveViews(liveViewsOf({ arrangement: 'single', editor: null, camera: { x: 0, y: 0, width: 1600, height: 1200 }, gate: null }, 2))
    expect(editorPointer(500, 350, canvasRect)).toBeNull()
    expect(inEditorView(500, 350, canvasRect)).toBe(false)
  })
})

describe("react-three-fiber's pointer computation", () => {
  function state() {
    const camera = new THREE.PerspectiveCamera(50, 2, 0.1, 100)
    camera.updateMatrixWorld()
    const raycaster = new THREE.Raycaster()
    ;(raycaster as { camera: THREE.Camera | undefined }).camera = undefined
    const canvas = { getBoundingClientRect: () => canvasRect } as unknown as HTMLCanvasElement
    return { camera, raycaster, pointer: new THREE.Vector2(), gl: { domElement: canvas }, size: { width: 800, height: 600 } } as unknown as RootState
  }
  const store = { getState: () => ({}) } as unknown as RootStore
  const event = (clientX: number, clientY: number) => ({ clientX, clientY, offsetX: clientX - 100, offsetY: clientY - 50 }) as unknown as PointerEvent

  it('casts the ray through the pointer as seen in the editor view', () => {
    setLiveViews(stacked())
    const s = state()
    createEditorEvents(store).compute!(event(500, 500), s)
    expect(s.pointer.toArray()).toEqual([0, 0])
    expect(s.raycaster.camera).toBe(s.camera)
    // Through the centre of the editor view: straight along the camera's view direction.
    expect(s.raycaster.ray.direction.z).toBeCloseTo(-1, 9)
  })
  it('casts no ray for a pointer in the camera view, so nothing is hit there', () => {
    setLiveViews(stacked())
    const s = state()
    createEditorEvents(store).compute!(event(500, 200), s)
    expect(s.raycaster.camera).toBeUndefined()
  })
})

it("the gizmo's pointer is measured across the editor view", () => {
  setLiveViews(stacked())
  const canvas = { getBoundingClientRect: () => canvasRect } as unknown as HTMLCanvasElement
  expect(editorGizmoPointer(canvas)({ clientX: 500, clientY: 500, button: 0 } as PointerEvent)).toEqual({ x: 0, y: 0, button: 0 })
  expect(editorGizmoPointer(canvas)({ clientX: 900, clientY: 350, button: 2 } as PointerEvent)).toEqual({ x: 1, y: 1, button: 2 })
})

it("the gizmo's pointer is recorded as given to three: in editor-view pixels, on the page, and with the drag's modifier keys", () => {
  setLiveViews(stacked())
  const canvas = { getBoundingClientRect: () => canvasRect } as unknown as HTMLCanvasElement
  const seen: GizmoPointer[] = []
  const pointer = editorGizmoPointer(canvas, (p) => seen.push(p))
  pointer({ clientX: 500, clientY: 500, button: 0, shiftKey: true, ctrlKey: false, metaKey: false } as PointerEvent)
  pointer({ clientX: 120, clientY: 360, button: -1, shiftKey: false, ctrlKey: false, metaKey: true } as PointerEvent)
  pointer({ clientX: 120, clientY: 360, button: -1, shiftKey: false, ctrlKey: true, metaKey: false } as PointerEvent)
  // The editor view's top left is at (100, 350) on the page.
  expect(seen).toEqual([
    { editorPx: { x: 400, y: 150 }, page: { x: 500, y: 500 }, shift: true, ctrl: false },
    { editorPx: { x: 20, y: 10 }, page: { x: 120, y: 360 }, shift: false, ctrl: true },
    { editorPx: { x: 20, y: 10 }, page: { x: 120, y: 360 }, shift: false, ctrl: true },
  ])
})

it("a near-miss offset moves the page point: three's pointer and the one recorded follow it together", () => {
  setLiveViews(stacked())
  const canvas = { getBoundingClientRect: () => canvasRect } as unknown as HTMLCanvasElement
  const seen: GizmoPointer[] = []
  let offset = { dx: 0, dy: 0 }
  const pointer = editorGizmoPointer(canvas, (p) => seen.push(p), () => offset)
  const event = { clientX: 480, clientY: 520, button: 0, shiftKey: false, ctrlKey: false, metaKey: false } as PointerEvent
  const plain = pointer(event)
  expect(plain.x).toBeCloseTo(-0.05, 9)
  expect(plain.y).toBeCloseTo(-0.2 / 1.5, 9)
  offset = { dx: 20, dy: -20 }
  // (500, 500) is the editor view's centre.
  expect(pointer(event)).toEqual({ x: 0, y: 0, button: 0 })
  expect(seen[1]).toEqual({ editorPx: { x: 400, y: 150 }, page: { x: 500, y: 500 }, shift: false, ctrl: false })
})

describe("the editor view's rectangle on the page (where a ring may lie)", () => {
  it('is the whole canvas before the views are measured, the editor rectangle in split, and null with no editor view', () => {
    expect(editorRectOnPage(canvasRect)).toEqual({ x: 100, y: 50, width: 800, height: 600 })
    setLiveViews(stacked())
    expect(editorRectOnPage(canvasRect)).toEqual({ x: 100, y: 350, width: 800, height: 300 })
    setLiveViews(liveViewsOf({ arrangement: 'single', editor: null, camera: { x: 0, y: 0, width: 1600, height: 1200 }, gate: null }, 2))
    expect(editorRectOnPage(canvasRect)).toBeNull()
  })
})

describe('the inset layout (M3 Task 6): input goes to the editor rectangle wherever it is', () => {
  // The 800 x 600 canvas at ratio 2: one view fills it, the other is the inset at (16, 404), 240 x 180 CSS px.
  const inset = (small: 'editor' | 'camera') => {
    const full = { x: 0, y: 0, width: 1600, height: 1200 }
    const corner = { x: 32, y: 808, width: 480, height: 360 }
    return liveViewsOf({ arrangement: 'inset', inset: small, editor: small === 'editor' ? corner : full, camera: small === 'editor' ? full : corner, gate: null }, 2)
  }
  function state() {
    const camera = new THREE.PerspectiveCamera(50, 2, 0.1, 100)
    camera.updateMatrixWorld()
    const raycaster = new THREE.Raycaster()
    ;(raycaster as { camera: THREE.Camera | undefined }).camera = undefined
    const canvas = { getBoundingClientRect: () => canvasRect } as unknown as HTMLCanvasElement
    return { camera, raycaster, pointer: new THREE.Vector2(), gl: { domElement: canvas }, size: { width: 800, height: 600 } } as unknown as RootState
  }
  const store = { getState: () => ({}) } as unknown as RootStore
  const event = (clientX: number, clientY: number) => ({ clientX, clientY }) as unknown as PointerEvent

  it('a pointer in the inset, when the editor is the inset, reaches the editor in its own coordinates', () => {
    setLiveViews(inset('editor'))
    // The inset's centre on the page: canvas (100, 50) + (16 + 120, 404 + 90).
    expect(editorPointer(236, 544, canvasRect)).toEqual({ x: 0, y: 0 })
    expect(inEditorView(236, 544, canvasRect)).toBe(true)
    const s = state()
    createEditorEvents(store).compute!(event(236, 544), s)
    expect(s.pointer.toArray()).toEqual([0, 0])
    expect(s.raycaster.camera).toBe(s.camera)
    // The large camera view around it is not the editor.
    expect(inEditorView(600, 200, canvasRect)).toBe(false)
    expect(editorRectOnPage(canvasRect)).toEqual({ x: 116, y: 454, width: 240, height: 180 })
  })
  it('a pointer in the inset, when the camera view is the inset, is ignored: the camera view covers the editor there', () => {
    setLiveViews(inset('camera'))
    expect(inEditorView(236, 544, canvasRect)).toBe(false)
    const s = state()
    createEditorEvents(store).compute!(event(236, 544), s)
    expect(s.raycaster.camera).toBeUndefined()
    // Elsewhere the large editor view takes it.
    expect(inEditorView(600, 200, canvasRect)).toBe(true)
    const t = state()
    createEditorEvents(store).compute!(event(500, 350), t)
    expect(t.pointer.toArray()).toEqual([0, 0])
    expect(t.raycaster.camera).toBe(t.camera)
  })
})
