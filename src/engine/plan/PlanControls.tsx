import { useThree } from '@react-three/fiber'
import { useCallback, useEffect, useMemo } from 'react'
import type * as THREE from 'three'
import { dragScaler, formatDragReadout, type DragScaler } from '../../core/math/fineDrag'
import { movedOnPlan, planViewAbout, planViewForPinch, planViewForWheel, screenToPlan, type PlanPoint, type PlanView } from '../../core/view/plan'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { holdInBounds } from '../commitTransform'
import { debugNote } from '../debugNote'
import { getObject } from '../objectRegistry'
import { useGestureElement } from '../gesturePointers'
import { claimTap, TAP_SLOP_PX } from '../tap'
import { abandonPlanEdit, aimLive, commitPlanEdit, moveOnFloor, objectChanged, pickPlan, planRect, planTool, setPlanDragging, worldPositionOf, type PlanTool } from './planScene'

type Point = { x: number; y: number }

/** The press that began the gesture (or the finger left after a pinch), and what the view and the object were then. */
type Press = { id: number; at: Point; view: PlanView; nodeId: string | null; draggable: boolean; tool: PlanTool | null }
/** An object being dragged: where it started, and the drag's running Fine scale per floor axis. */
type Drag = { nodeId: string; object: THREE.Object3D; start: PlanPoint; scale: { x: DragScaler; z: DragScaler } }

const editor = () => useEditorStore.getState()

/**
 * The plan's pointer input (spec 7.5; rulings P3 and P4), one gesture at a time:
 *
 * - **A tap** (a press that moves at most `TAP_SLOP_PX`) selects what it picks (`pickPlan`: a light's or camera's symbol, else the topmost
 *   object); on empty space nothing claims it and the viewport deselects.
 * - **A one-finger (or left-button) drag** that starts on an object moves it on the floor, its height kept, following the finger exactly
 *   (`movedOnPlan`): a tenth of the travel with Fine (the toggle, or Shift held), in whole move steps from where it started with Snap (the
 *   toggle, or Ctrl or Cmd held). A live readout shows the change while it goes. It selects the object (without opening the drawer) and is
 *   committed as one undo step when the finger lifts (or the system takes it). In a read-only scene, and with the middle mouse button, it pans.
 * - **A drag on empty space** pans: the floor point under the finger stays under it.
 * - **Two fingers** pinch and pan together: the floor point under their first midpoint stays under their midpoint, zoomed by their spread.
 *   Lifting one leaves the other panning. A second finger while an object is being dragged is not taken (the drag goes on).
 * - **The mouse wheel** (and a trackpad pinch, which arrives as one) zooms about the cursor. No rotation.
 * - **A press-and-hold** (hold.ts) drops its pointer through the same path as the orbit and the gizmo (`useGestureElement`'s `onDrop`):
 *   a pan goes back to the view the press found, a drag puts the object back, so a held finger opens its ring and changes nothing else.
 *   A finger that moves past the hold's allowance first is a pan or a drag, and no ring opens.
 *
 * - **A plan tool** (`planTool`: wall mode) takes every one-finger gesture instead (press, drag past the tap allowance, release, as floor
 *   points; a tap is claimed, so it neither selects nor marks the add point); a second finger cancels it and pinches as above.
 *
 * Presses are given to it by its stand-in element (gesturePointers.ts): moves and releases of its own pointers only, whatever else is on
 * the screen. Every pan and zoom is a change of the editor store's `planView` (an editor-only frame); a drag moves the three.js object
 * and asks for frames until it is committed.
 */
export class PlanGesture {
  /** Whether the latest press was taken (asked by the stand-in right after the press). */
  took = false
  private el: HTMLElement | null = null
  private pointers = new Map<number, Point>()
  private mode: 'idle' | 'pending' | 'pan' | 'drag' | 'pinch' | 'tool' = 'idle'
  private press: Press | null = null
  private drag: Drag | null = null
  private pinch: { a: number; b: number; a0: Point; b0: Point; view: PlanView } | null = null

  connect(el: HTMLElement): void {
    this.dispose()
    this.el = el
    el.addEventListener('pointerdown', this.onDown)
    el.addEventListener('wheel', this.onWheel, { passive: false })
    el.ownerDocument.addEventListener('pointermove', this.onMove)
    el.ownerDocument.addEventListener('pointerup', this.onUp)
    el.ownerDocument.addEventListener('pointercancel', this.onUp)
  }

  /** Stops listening; a drag in progress is committed where it is. */
  dispose(): void {
    const el = this.el
    if (!el) return
    el.removeEventListener('pointerdown', this.onDown)
    el.removeEventListener('wheel', this.onWheel)
    el.ownerDocument.removeEventListener('pointermove', this.onMove)
    el.ownerDocument.removeEventListener('pointerup', this.onUp)
    el.ownerDocument.removeEventListener('pointercancel', this.onUp)
    this.el = null
    this.endDrag(true)
    this.cancelTool()
    this.reset()
  }

  /** A press-and-hold took pointer `id`: what it began is undone (the view, or the object), before the stand-in gives its release. */
  drop(id: number): void {
    debugNote('plan', 'dropped by a hold', () => ({ pointerId: id, mode: this.mode }))
    if (this.drag && this.press?.id === id) {
      abandonPlanEdit(this.drag.nodeId, this.drag.object)
      this.drag = null
      setPlanDragging(null)
      editor().setDragReadout(null)
    } else if (this.press?.id === id && this.press.tool) {
      this.cancelTool()
    } else if (this.press?.id === id && (this.mode === 'pan' || this.mode === 'pending')) {
      if (editor().planView !== this.press.view) editor().setPlanView(this.press.view)
    }
    this.pointers.delete(id)
    this.reset()
  }

  /** Abandons the tool's gesture in progress, if any. */
  private cancelTool(): void {
    const t = this.press?.tool
    if (!t) return
    this.press = this.press && { ...this.press, tool: null }
    if (this.mode === 'tool' || this.mode === 'pending') this.mode = 'idle'
    t.cancel()
  }

  /** A page point as a floor point of the plan. */
  private floor(p: Point): PlanPoint {
    const rect = planRect()!
    return screenToPlan(editor().planView, rect, p)
  }

  private reset(): void {
    this.pointers.clear()
    this.mode = 'idle'
    this.press = null
    this.pinch = null
  }

  private onDown = (e: Event): void => {
    const pe = e as PointerEvent
    this.took = false
    if (pe.pointerType === 'mouse' && pe.button !== 0 && pe.button !== 1) return
    if (!planRect()) return
    if (this.mode === 'drag' || this.pointers.size >= 2) return debugNote('plan', 'press not taken (busy)', () => ({ pointerId: pe.pointerId, mode: this.mode }))
    const at = { x: pe.clientX, y: pe.clientY }
    if (this.pointers.size === 0) {
      const middle = pe.pointerType === 'mouse' && pe.button === 1
      const readOnly = useDocumentStore.getState().readOnly
      const tool = middle || readOnly ? null : planTool()
      const nodeId = middle || tool ? null : pickPlan(at.x, at.y).nodeId
      this.press = { id: pe.pointerId, at, view: editor().planView, nodeId, draggable: !readOnly, tool }
      this.mode = 'pending'
      debugNote('plan', 'press', () => ({ pointerId: pe.pointerId, nodeId, tool: tool !== null }))
      tool?.press(this.floor(at))
    } else {
      // A second finger: a pinch, which ends what a tool began.
      this.cancelTool()
      const [otherId, other] = [...this.pointers][0]!
      this.pinch = { a: otherId, b: pe.pointerId, a0: { ...other }, b0: at, view: editor().planView }
      this.mode = 'pinch'
      debugNote('plan', 'pinch', () => ({ pointers: [otherId, pe.pointerId] }))
    }
    // The live position, apart from where it went down (the press and the pinch keep that).
    this.pointers.set(pe.pointerId, { ...at })
    this.took = true
  }

  private onMove = (e: Event): void => {
    const pe = e as PointerEvent
    const p = this.pointers.get(pe.pointerId)
    if (!p) return
    p.x = pe.clientX
    p.y = pe.clientY
    const rect = planRect()
    if (!rect) return
    // A tool gesture whose tool is no longer the plan's (wall mode ended while the finger was down) is cancelled, and moves nothing more.
    if (this.press?.tool && this.press.tool !== planTool()) this.cancelTool()
    if (this.mode === 'pending' && this.press) {
      if (Math.hypot(p.x - this.press.at.x, p.y - this.press.at.y) <= TAP_SLOP_PX) return
      this.mode = this.press.tool ? 'tool' : this.startDrag() ? 'drag' : 'pan'
    }
    if (this.mode === 'tool' && this.press?.tool) {
      this.press.tool.drag(this.floor(p), editor().fineEnabled || pe.shiftKey)
    } else if (this.mode === 'pan' && this.press) {
      const view = this.press.view
      editor().setPlanView(planViewAbout(rect, p, screenToPlan(view, rect, this.press.at), view.metresPerPixel))
    } else if (this.mode === 'drag' && this.drag && this.press) {
      const e2 = editor()
      const fine = e2.fineEnabled || pe.shiftKey
      const snap = e2.snapEnabled || pe.ctrlKey || pe.metaKey
      const d = this.drag
      const to = movedOnPlan(d.start, this.press.at, p, this.press.view.metresPerPixel, { snapStep: snap ? e2.translateStep : null, scale: d.scale, fine })
      moveOnFloor(d.object, to)
      // Held inside the scene's bounds, as the commit will store it (M3 Task 5b).
      holdInBounds(d.nodeId, d.object)
      // An aimed light or camera turns to keep facing its target as it goes (spec 7.6).
      aimLive(d.nodeId, d.object)
      // The readout shows the move the object got, after the bounds held it (ruling R8).
      const w = worldPositionOf(d.object)
      e2.setDragReadout(formatDragReadout({ kind: 'move', delta: { x: w.x - d.start.x, y: 0, z: w.z - d.start.z } }, fine, snap), { x: p.x, y: p.y })
      objectChanged()
    } else if (this.mode === 'pinch' && this.pinch) {
      const a = this.pointers.get(this.pinch.a)
      const b = this.pointers.get(this.pinch.b)
      if (a && b) editor().setPlanView(planViewForPinch(rect, this.pinch.view, this.pinch.a0, this.pinch.b0, a, b))
    }
  }

  /** A press on an object that moves becomes its drag (selected, without opening the drawer). False: it pans. */
  private startDrag(): boolean {
    const id = this.press?.draggable ? this.press.nodeId : null
    const object = id !== null ? getObject(id) : undefined
    if (id === null || !object) return false
    const w = worldPositionOf(object)
    this.drag = { nodeId: id, object, start: { x: w.x, z: w.z }, scale: { x: dragScaler(), z: dragScaler() } }
    setPlanDragging(id)
    if (editor().selectedId !== id) useEditorStore.setState({ selectedId: id })
    debugNote('plan', 'drag started', () => ({ nodeId: id }))
    return true
  }

  private endDrag(commit: boolean): void {
    const d = this.drag
    if (!d) return
    this.drag = null
    setPlanDragging(null)
    editor().setDragReadout(null)
    if (commit) commitPlanEdit(d.nodeId, d.object)
    else abandonPlanEdit(d.nodeId, d.object)
    // The overlay drops the distance label in the next frame.
    objectChanged()
  }

  private onUp = (e: Event): void => {
    const pe = e as PointerEvent
    if (!this.pointers.has(pe.pointerId)) return
    this.pointers.delete(pe.pointerId)
    debugNote('plan', `release (${pe.type})`, () => ({ pointerId: pe.pointerId, mode: this.mode }))
    const tool = this.press?.id === pe.pointerId ? this.press.tool : null
    if (tool && tool !== planTool()) {
      // Its tool went away while the finger was down (wall mode ended): cancelled, nothing drawn, nothing claimed.
      this.cancelTool()
    } else if (tool && (this.mode === 'pending' || this.mode === 'tool')) {
      // The tool's: a tap is claimed (the viewport neither deselects nor marks the add point); a cancel abandons it.
      const tap = this.mode === 'pending'
      if (tap) claimTap()
      this.press = this.press && { ...this.press, tool: null }
      if (pe.type === 'pointerup') tool.release(this.floor({ x: pe.clientX, y: pe.clientY }), tap, editor().fineEnabled || pe.shiftKey)
      else tool.cancel()
    } else if (this.mode === 'pending' && this.press?.id === pe.pointerId) {
      // A tap: what it picked is selected (an empty spot is left to the viewport, which deselects).
      if (pe.type === 'pointerup' && this.press.nodeId !== null) {
        claimTap()
        editor().select(this.press.nodeId)
      }
    } else if (this.mode === 'drag' && this.press?.id === pe.pointerId) {
      this.endDrag(true)
    } else if (this.mode === 'pinch') {
      // The finger left pans from here.
      const [id, p] = [...this.pointers][0] ?? []
      if (id !== undefined && p) {
        this.press = { id, at: { ...p }, view: editor().planView, nodeId: null, draggable: false, tool: null }
        this.pinch = null
        this.mode = 'pan'
        return
      }
    }
    if (this.pointers.size === 0) this.reset()
  }

  private onWheel = (e: Event): void => {
    const we = e as WheelEvent
    const rect = planRect()
    if (!rect) return
    we.preventDefault()
    const px = we.deltaMode === 1 ? we.deltaY * 16 : we.deltaMode === 2 ? we.deltaY * rect.height : we.deltaY
    editor().setPlanView(planViewForWheel(rect, editor().planView, { x: we.clientX, y: we.clientY }, px))
  }
}

/**
 * Mounts the plan's input on the canvas while the plan is shown (see `PlanGesture`). Its presses come through a stand-in element
 * (`useGestureElement`, shared: a pinch takes a second finger), whose release path a press-and-hold drops a pointer through.
 * StrictMode-safe: the gesture is connected in an effect and disposed by its cleanup, so a remount leaves exactly one set of listeners.
 */
export function PlanControls() {
  const gl = useThree((s) => s.gl)
  const events = useThree((s) => s.events)
  const element = (events.connected as HTMLElement | undefined) ?? gl.domElement
  const gesture = useMemo(() => new PlanGesture(), [])
  const tookUp = useCallback(() => gesture.took, [gesture])
  const dropped = useCallback((id: number) => gesture.drop(id), [gesture])
  const standIn = useGestureElement(element, true, tookUp, dropped, 'plan')
  useEffect(() => {
    gesture.connect(standIn)
    return () => gesture.dispose()
  }, [gesture, standIn])
  return null
}
