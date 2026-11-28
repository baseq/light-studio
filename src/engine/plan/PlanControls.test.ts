// @vitest-environment jsdom
import * as THREE from 'three'
import { addNode } from '../../core/scene/edit'
import { createEmptyScene, createLight } from '../../core/schema/factory'
import { planToScreen, planViewForPinch, screenToPlan, type PlanView } from '../../core/view/plan'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { registerObject } from '../objectRegistry'
import { PlanGesture } from './PlanControls'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const VIEW: PlanView = { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }
/** With no canvas and no measured views, the plan is the window (jsdom's 1024 x 768). */
const RECT = { x: 0, y: 0, width: 1024, height: 768 }

let el: HTMLDivElement
let gesture: PlanGesture
const unregister: (() => void)[] = []

function pointer(type: string, id: number, x: number, y: number, target: EventTarget, pointerType = 'touch') {
  const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 })
  Object.defineProperties(e, { pointerId: { value: id }, pointerType: { value: pointerType }, isPrimary: { value: true } })
  target.dispatchEvent(e)
  return e
}
const down = (id: number, x: number, y: number) => pointer('pointerdown', id, x, y, el)
const move = (id: number, x: number, y: number) => pointer('pointermove', id, x, y, document)
const up = (id: number, x: number, y: number) => pointer('pointerup', id, x, y, document)

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, editorProjection: 'plan', planView: VIEW, snapEnabled: false })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  el = document.createElement('div')
  document.body.appendChild(el)
  gesture = new PlanGesture()
  gesture.connect(el)
})

afterEach(() => {
  gesture.dispose()
  el.remove()
  for (const u of unregister.splice(0)) u()
})

/** A light at floor point (x, z), 2 m up, picked by its symbol. */
function light(id: string, x: number, z: number) {
  const node = createLight('spot', id)
  S().apply((d) => addNode(d, { ...node, id, transform: { ...node.transform, position: { x, y: 2, z } } }))
  S().load(S().doc)
  const g = new THREE.Group()
  g.position.set(x, 2, z)
  g.updateMatrixWorld(true)
  unregister.push(registerObject(id, g))
  return g
}

describe('PlanGesture', () => {
  it('a one-finger drag on empty space pans: the floor point under the finger stays under it', () => {
    const from = { x: 200, y: 600 }
    const under = screenToPlan(VIEW, RECT, from)
    down(1, from.x, from.y)
    for (let i = 1; i <= 5; i++) move(1, from.x + 20 * i, from.y - 10 * i)
    up(1, from.x + 100, from.y - 50)
    const now = planToScreen(E().planView, RECT, under)
    expect(now.x).toBeCloseTo(300, 9)
    expect(now.y).toBeCloseTo(550, 9)
    expect(E().planView.metresPerPixel).toBe(0.01)
  })

  it('a wobble within the tap allowance neither pans nor drags; a tap on a symbol selects it', () => {
    light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, at.x + 5, at.y)
    move(1, at.x + 7, at.y + 2)
    up(1, at.x + 7, at.y + 2)
    expect(E().planView).toBe(VIEW)
    expect(E().selectedId).toBe('L')
    expect(S().canUndo).toBe(false)
  })

  it('a drag that starts on an object moves it by the travel exactly, height kept, selected, in one undo step; the view stays', () => {
    const g = light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, at.x, at.y)
    for (let i = 1; i <= 10; i++) move(1, at.x + 10 * i, at.y + 3 * i)
    expect(g.position.x).toBeCloseTo(2, 12)
    up(1, at.x + 100, at.y + 30)
    expect(S().doc.nodes.L!.transform.position).toEqual({ x: 1 + 100 * 0.01, y: 2, z: 1 + 30 * 0.01 })
    expect(E().selectedId).toBe('L')
    expect(E().planView).toBe(VIEW)
    S().undo()
    expect(S().doc.nodes.L!.transform.position).toEqual({ x: 1, y: 2, z: 1 })
    expect(S().canUndo).toBe(false)
  })

  it('snaps the dragged object to the move step when snapping is on', () => {
    useEditorStore.setState({ snapEnabled: true, translateStep: 0.25 })
    light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, at.x, at.y)
    move(1, at.x + 33, at.y + 11)
    up(1, at.x + 33, at.y + 11)
    expect(S().doc.nodes.L!.transform.position).toEqual({ x: 1.25, y: 2, z: 1 })
  })

  it('a pointer dropped by a hold puts back what its press began: the view of a pan, the object of a drag (no undo step)', () => {
    down(1, 100, 100)
    move(1, 108, 104)
    expect(E().planView).not.toBe(VIEW)
    gesture.drop(1)
    expect(E().planView).toEqual(VIEW)
    // The stand-in then gives the dropped pointer's release: nothing more happens.
    up(1, 108, 104)
    expect(E().planView).toEqual(VIEW)

    const g = light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(2, at.x, at.y)
    move(2, at.x + 7, at.y)
    expect(g.position.x).toBeCloseTo(1.07, 12)
    gesture.drop(2)
    expect(g.position.x).toBe(1)
    pointer('pointercancel', 2, at.x + 7, at.y, document)
    expect(S().doc.nodes.L!.transform.position.x).toBe(1)
    expect(S().canUndo).toBe(false)
  })

  it('two fingers pinch and pan about their midpoint; lifting one leaves the other panning', () => {
    const a0 = { x: 300, y: 400 }
    const b0 = { x: 500, y: 400 }
    down(1, a0.x, a0.y)
    down(2, b0.x, b0.y)
    move(1, 330, 380)
    move(2, 450, 380)
    expect(E().planView).toEqual(planViewForPinch(RECT, VIEW, a0, b0, { x: 330, y: 380 }, { x: 450, y: 380 }))
    up(1, 330, 380)
    const view = E().planView
    const under = screenToPlan(view, RECT, { x: 450, y: 380 })
    move(2, 470, 390)
    const now = planToScreen(E().planView, RECT, under)
    expect(now.x).toBeCloseTo(470, 9)
    expect(now.y).toBeCloseTo(390, 9)
  })

  it('a second finger during an object drag is not taken; the drag goes on', () => {
    const g = light('L', 0, 0)
    const at = planToScreen(VIEW, RECT, { x: 0, z: 0 })
    down(1, at.x, at.y)
    move(1, at.x + 20, at.y)
    down(2, 100, 100)
    expect(gesture.took).toBe(false)
    move(1, at.x + 50, at.y)
    expect(g.position.x).toBeCloseTo(0.5, 12)
    expect(E().planView).toBe(VIEW)
  })

  it('the wheel zooms about the cursor', () => {
    const at = { x: 700, y: 200 }
    const under = screenToPlan(VIEW, RECT, at)
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, clientX: at.x, clientY: at.y, cancelable: true }))
    expect(E().planView.metresPerPixel).toBeGreaterThan(0.01)
    const now = planToScreen(E().planView, RECT, under)
    expect(now.x).toBeCloseTo(at.x, 9)
    expect(now.y).toBeCloseTo(at.y, 9)
  })
})
