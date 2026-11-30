// @vitest-environment jsdom
import * as THREE from 'three'
import { addNode } from '../../core/scene/edit'
import { createEmptyScene, createLight } from '../../core/schema/factory'
import { planToScreen, planViewForPinch, screenToPlan, type PlanView } from '../../core/view/plan'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { registerObject } from '../objectRegistry'
import { resetTapClaim, tapClaimed } from '../tap'
import { PlanGesture } from './PlanControls'
import { setPlanTool } from './planScene'
import type { PlacedNode } from '../../core/schema/types'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const VIEW: PlanView = { centre: { x: 0, z: 0 }, metresPerPixel: 0.01 }
/** With no canvas and no measured views, the plan is the window (jsdom's 1024 x 768). */
const RECT = { x: 0, y: 0, width: 1024, height: 768 }

let el: HTMLDivElement
let gesture: PlanGesture
const unregister: (() => void)[] = []

type Keys = { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }
function pointer(type: string, id: number, x: number, y: number, target: EventTarget, pointerType = 'touch', keys: Keys = {}) {
  const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, ...keys })
  Object.defineProperties(e, { pointerId: { value: id }, pointerType: { value: pointerType }, isPrimary: { value: true } })
  target.dispatchEvent(e)
  return e
}
const down = (id: number, x: number, y: number) => pointer('pointerdown', id, x, y, el)
const move = (id: number, x: number, y: number, keys: Keys = {}) => pointer('pointermove', id, x, y, document, 'touch', keys)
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
    expect((S().doc.nodes.L as PlacedNode).transform.position).toEqual({ x: 1 + 100 * 0.01, y: 2, z: 1 + 30 * 0.01 })
    expect(E().selectedId).toBe('L')
    expect(E().planView).toBe(VIEW)
    S().undo()
    expect((S().doc.nodes.L as PlacedNode).transform.position).toEqual({ x: 1, y: 2, z: 1 })
    expect(S().canUndo).toBe(false)
  })

  it('snaps the dragged object to the move step when snapping is on', () => {
    useEditorStore.setState({ snapEnabled: true, translateStep: 0.25 })
    light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, at.x, at.y)
    move(1, at.x + 33, at.y + 11)
    up(1, at.x + 33, at.y + 11)
    expect((S().doc.nodes.L as PlacedNode).transform.position).toEqual({ x: 1.25, y: 2, z: 1 })
  })

  it('with Snap on, the dragged object moves in whole move steps from where it started, not to a grid', () => {
    useEditorStore.setState({ snapEnabled: true, translateStep: 0.1 })
    light('L', 1.23, 0.5)
    const at = planToScreen(VIEW, RECT, { x: 1.23, z: 0.5 })
    down(1, at.x, at.y)
    move(1, at.x + 37, at.y)
    up(1, at.x + 37, at.y)
    expect((S().doc.nodes.L as PlacedNode).transform.position).toEqual({ x: 1.63, y: 2, z: 0.5 })
  })

  it('with Fine on (the toggle, or Shift held) the object follows at a tenth; Ctrl or Cmd snaps; the readout shows the change, cleared on release', () => {
    useEditorStore.setState({ fineEnabled: true })
    const g = light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, at.x, at.y)
    move(1, at.x + 100, at.y)
    expect(g.position.x).toBeCloseTo(1.1, 12)
    expect(E().dragReadout).toEqual({ text: '+10 cm along X · Fine', at: { x: at.x + 100, y: at.y } })
    up(1, at.x + 100, at.y)
    expect(E().dragReadout).toBeNull()
    expect((S().doc.nodes.L as PlacedNode).transform.position.x).toBeCloseTo(1.1, 12)

    useEditorStore.setState({ fineEnabled: false, translateStep: 0.25 })
    const from = planToScreen(VIEW, RECT, { x: 1.1, z: 1 })
    down(2, from.x, from.y)
    move(2, from.x + 100, from.y, { shiftKey: true })
    expect(g.position.x).toBeCloseTo(1.2, 12)
    // Shift let go mid-drag: no jump, then the full amount again.
    move(2, from.x + 100, from.y)
    expect(g.position.x).toBeCloseTo(1.2, 12)
    move(2, from.x + 140, from.y, { ctrlKey: true })
    expect(g.position.x).toBeCloseTo(1.6, 12)
    expect(E().dragReadout?.text).toBe('+50 cm along X · Snap')
    move(2, from.x + 140, from.y, { metaKey: true })
    expect(E().dragReadout?.text).toBe('+50 cm along X · Snap')
    up(2, from.x + 140, from.y)
    expect(E().dragReadout).toBeNull()
    // One undo step per drag.
    S().undo()
    expect((S().doc.nodes.L as PlacedNode).transform.position.x).toBeCloseTo(1.1, 12)
  })

  it('a drag dropped by a hold leaves no readout', () => {
    light('L', 1, 1)
    const at = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, at.x, at.y)
    move(1, at.x + 50, at.y)
    expect(E().dragReadout).not.toBeNull()
    gesture.drop(1)
    expect(E().dragReadout).toBeNull()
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
    expect((S().doc.nodes.L as PlacedNode).transform.position.x).toBe(1)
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

describe('PlanGesture with a plan tool (wall mode)', () => {
  type Call = [string, ...unknown[]]
  let calls: Call[]
  const at = (x: number, y: number) => screenToPlan(VIEW, RECT, { x, y })
  beforeEach(() => {
    calls = []
    setPlanTool({
      press: (p) => calls.push(['press', p]),
      drag: (p, fine) => calls.push(['drag', p, fine]),
      release: (p, tap, fine) => calls.push(['release', p, tap, fine]),
      cancel: () => calls.push(['cancel']),
    })
  })
  afterEach(() => setPlanTool(null))

  it('tells the tool whether Fine is on (the toggle, or Shift held) as it drags and at the release', () => {
    down(1, 100, 100)
    move(1, 150, 100, { shiftKey: true })
    move(1, 160, 100)
    useEditorStore.setState({ fineEnabled: true })
    move(1, 170, 100)
    up(1, 170, 100)
    expect(calls).toEqual([
      ['press', at(100, 100)],
      ['drag', at(150, 100), true],
      ['drag', at(160, 100), false],
      ['drag', at(170, 100), true],
      ['release', at(170, 100), false, true],
    ])
  })

  it('a press-drag-lift goes to the tool in floor points; it neither pans nor moves an object under it', () => {
    const g = light('L', 1, 1)
    const from = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    down(1, from.x, from.y)
    move(1, from.x + 50, from.y)
    move(1, from.x + 100, from.y + 20)
    up(1, from.x + 100, from.y + 20)
    expect(calls).toEqual([
      ['press', at(from.x, from.y)],
      ['drag', at(from.x + 50, from.y), false],
      ['drag', at(from.x + 100, from.y + 20), false],
      ['release', at(from.x + 100, from.y + 20), false, false],
    ])
    expect(E().planView).toBe(VIEW)
    expect(g.position.x).toBe(1)
    expect(S().canUndo).toBe(false)
  })

  it('a tap goes to the tool as a tap and is claimed (nothing selected, no add point); a wobble within the allowance is still a tap', () => {
    light('L', 1, 1)
    const p = planToScreen(VIEW, RECT, { x: 1, z: 1 })
    resetTapClaim()
    down(1, p.x, p.y)
    move(1, p.x + 3, p.y)
    up(1, p.x + 3, p.y)
    expect(calls).toEqual([['press', at(p.x, p.y)], ['release', at(p.x + 3, p.y), true, false]])
    expect(tapClaimed()).toBe(true)
    expect(E().selectedId).toBeNull()
  })

  it('two fingers still pinch and pan; the first finger’s tool gesture is cancelled', () => {
    const a0 = { x: 300, y: 400 }
    const b0 = { x: 500, y: 400 }
    down(1, a0.x, a0.y)
    down(2, b0.x, b0.y)
    move(1, 330, 380)
    move(2, 450, 380)
    expect(E().planView).toEqual(planViewForPinch(RECT, VIEW, a0, b0, { x: 330, y: 380 }, { x: 450, y: 380 }))
    expect(calls).toEqual([['press', at(a0.x, a0.y)], ['cancel']])
    // The finger left after the pinch pans, as without a tool; its release is no tool gesture.
    up(1, 330, 380)
    up(2, 450, 380)
    expect(calls).toEqual([['press', at(a0.x, a0.y)], ['cancel']])
  })

  it('a tool gesture dropped (by a hold, or the controls going away) is cancelled', () => {
    down(1, 100, 100)
    move(1, 150, 100)
    gesture.drop(1)
    expect(calls.at(-1)).toEqual(['cancel'])
    down(2, 100, 100)
    move(2, 150, 100)
    gesture.dispose()
    expect(calls.at(-1)).toEqual(['cancel'])
  })

  it('a gesture whose tool is no longer the plan’s (wall mode ended mid-drag) is cancelled: no more drags, no release', () => {
    down(1, 100, 100)
    move(1, 150, 100)
    setPlanTool(null)
    move(1, 200, 100)
    up(1, 200, 100)
    expect(calls).toEqual([['press', at(100, 100)], ['drag', at(150, 100), false], ['cancel']])
    // A tap begun before the tool went away is cancelled too, not claimed as the tool's.
    setPlanTool({ press: (p) => calls.push(['press', p]), drag: () => {}, release: (p, tap) => calls.push(['release', p, tap]), cancel: () => calls.push(['cancel']) })
    calls = []
    down(2, 300, 300)
    setPlanTool(null)
    up(2, 300, 300)
    expect(calls).toEqual([['press', at(300, 300)], ['cancel']])
  })

  it('a read-only scene leaves the plan as it is without a tool', () => {
    S().setReadOnly(true)
    down(1, 200, 600)
    move(1, 300, 550)
    up(1, 300, 550)
    expect(calls).toEqual([])
    expect(E().planView).not.toBe(VIEW)
  })
})
