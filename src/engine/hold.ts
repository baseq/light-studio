import type { Vec3 } from '../core/schema/types'
import { debugNote } from './debugNote'

/** How long a pointer must stay down, roughly still, to be a press-and-hold (ms). */
export const HOLD_MS = 400
/** How far a held pointer may wobble before it is an orbit or a drag instead (CSS px from where it went down). */
export const HOLD_SLOP_PX = 10
/** After the held pointer comes up, how long a click is still taken for the hold's own (a touch's click can come a little later). */
const CLICK_AFTER_HOLD_MS = 500

export type HoldEvent = {
  pointerId: number
  client: { x: number; y: number }
  nodeId: string | null
  floorPoint: { x: number; y: number; z: number } | null
  /** A finger or pen held still, a right-click (the context menu), or a held primary mouse button. */
  button: 'touch' | 'right' | 'hold-mouse'
}

let holds = 0
let last: HoldEvent | null = null

/** Records a hold the editor acted on, for the browser tests (`lastHold`). */
export function noteHold(e: HoldEvent): void {
  holds++
  last = e
}

/** How many holds the editor has acted on, and the last one. */
export function lastHold(): { count: number; event: HoldEvent | null } {
  return { count: holds, event: last }
}

export type HoldPick = (clientX: number, clientY: number) => { nodeId: string | null; floorPoint: Vec3 | null }

export type HoldOptions = {
  /** Whether a press or context menu at a page point may become a hold (the editor view only); everywhere by default. */
  accepts?: (clientX: number, clientY: number) => boolean
}

/**
 * Watches `el` for press-and-hold: a pointer that went down alone (no other pointer down on `el`), stays within `HOLD_SLOP_PX` of where it
 * went down for `HOLD_MS`, and is still down; and for the context menu (a right-click, at once). A second pointer going down (a pinch), a
 * larger move, or the pointer coming up first ends the wait. A right or middle mouse press never starts one (the context menu stands for
 * the right button).
 *
 * On a hold it first calls `release(pointerId)` (the orbit and the gizmo drop the pointer, so the rest of its life moves and ends nothing),
 * then `pick` at the pointer's latest position and `onHold`. The click the held pointer's release may still produce is swallowed (at the
 * window, in the capture phase, before anything on the page sees it), up to the next press of any pointer (anywhere, even with the
 * held one still down) or `CLICK_AFTER_HOLD_MS` after the release. Every context menu on `el` is prevented, a touch long-press's included (the hold has already happened, or will not). While
 * installed, `el` has the long-press callout and text selection turned off. Returns the function that uninstalls it all.
 */
export function createHoldDetector(el: HTMLElement, pick: HoldPick, onHold: (e: HoldEvent) => void, release: (pointerId: number) => void, options: HoldOptions = {}): () => void {
  const accepts = options.accepts ?? (() => true)
  const win = el.ownerDocument.defaultView ?? window
  /** Pointers down on `el` (accepted ones), with their type and button. */
  const down = new Map<number, { type: string; button: number }>()
  type Pending = { id: number; type: string; x0: number; y0: number; x: number; y: number; timer?: ReturnType<typeof setTimeout> }
  let pending: Pending | null = null
  /** Pointers whose hold fired and that are still down. */
  const held = new Set<number>()
  /** The last right-button press: where it went down and whether it then moved past the allowance (a right-drag pans the orbit). */
  let rightPress: { id: number; x0: number; y0: number; dragged: boolean } | null = null
  let swallowClick = false
  let swallowTimer: ReturnType<typeof setTimeout> | null = null

  const stopSwallowing = () => {
    swallowClick = false
    if (swallowTimer !== null) clearTimeout(swallowTimer)
    swallowTimer = null
  }
  const cancel = (why: string) => {
    if (pending) debugNote('hold', `wait ended: ${why}`, () => ({ pointerId: pending?.id }))
    if (pending?.timer !== undefined) clearTimeout(pending.timer)
    pending = null
  }
  const fire = (pointerId: number, x: number, y: number, button: HoldEvent['button']) => {
    debugNote('hold', 'fired', () => ({ pointerId, x, y, button }))
    release(pointerId)
    const hit = pick(x, y)
    onHold({ pointerId, client: { x, y }, nodeId: hit.nodeId, floorPoint: hit.floorPoint, button })
  }

  const onDown = (e: PointerEvent) => {
    if (!accepts(e.clientX, e.clientY)) return debugNote('hold', 'press not accepted (outside the editor view)', () => ({ pointerId: e.pointerId }))
    // A primary press means no other pointer of its kind is down: any still recorded lost its release (as in gesturePointers.ts).
    if (e.isPrimary) {
      for (const [id, p] of [...down]) {
        if (p.type !== e.pointerType) continue
        down.delete(id)
        held.delete(id)
        if (pending?.id === id) cancel('a stale pointer was forgotten')
      }
    }
    down.set(e.pointerId, { type: e.pointerType, button: e.button })
    if (e.pointerType === 'mouse' && e.button === 2) rightPress = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dragged: false }
    if (down.size > 1) return cancel('a second pointer went down')
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const p: Pending = { id: e.pointerId, type: e.pointerType, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY }
    p.timer = setTimeout(() => {
      pending = null
      held.add(p.id)
      stopSwallowing()
      swallowClick = true
      fire(p.id, p.x, p.y, p.type === 'mouse' ? 'hold-mouse' : 'touch')
    }, HOLD_MS)
    pending = p
    debugNote('hold', 'waiting', () => ({ pointerId: p.id, type: p.type }))
  }
  const onMove = (e: PointerEvent) => {
    if (rightPress?.id === e.pointerId && down.has(e.pointerId) && Math.hypot(e.clientX - rightPress.x0, e.clientY - rightPress.y0) > HOLD_SLOP_PX) rightPress.dragged = true
    if (!pending || pending.id !== e.pointerId) return
    pending.x = e.clientX
    pending.y = e.clientY
    if (Math.hypot(e.clientX - pending.x0, e.clientY - pending.y0) > HOLD_SLOP_PX) cancel('moved past the allowance')
  }
  const onEnd = (e: PointerEvent) => {
    down.delete(e.pointerId)
    if (pending?.id === e.pointerId) cancel(e.type)
    if (held.delete(e.pointerId) && swallowClick) {
      if (swallowTimer !== null) clearTimeout(swallowTimer)
      swallowTimer = setTimeout(stopSwallowing, CLICK_AFTER_HOLD_MS)
    }
  }
  // Any press (a tap on a ring item, say, with the holding finger still down or already lifted) comes after the hold's own click, if there
  // was one: its click is its own. A held pointer cannot go down again while down, so a press with a held pointer's id is a new press whose
  // release was lost (a mouse or pen reuses its id: let go outside the window); it is no longer held (deferred-minors A3).
  const onAnyDown = (e: PointerEvent) => {
    held.delete(e.pointerId)
    stopSwallowing()
  }
  const onClick = (e: MouseEvent) => {
    if (!swallowClick) return
    debugNote('hold', 'swallowed the hold\'s click')
    stopSwallowing()
    e.preventDefault()
    e.stopPropagation()
  }
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault()
    if (!accepts(e.clientX, e.clientY)) return
    const type = (e as Partial<PointerEvent>).pointerType
    // A touch or pen long-press: the hold is (or is not) made by the pointer's own press, never by its context menu.
    if (type === 'touch' || type === 'pen' || pending !== null || held.size > 0) return
    // A right-button drag pans the orbit: where the menu comes at its release (Windows), it is not a right-click.
    const right = rightPress
    rightPress = null
    if (right?.dragged) return debugNote('hold', 'a right-button drag: no ring')
    let id = typeof (e as Partial<PointerEvent>).pointerId === 'number' ? (e as PointerEvent).pointerId : -1
    for (const [pid, p] of down) if (p.type === 'mouse' && p.button === 2) id = pid
    fire(id, e.clientX, e.clientY, 'right')
  }

  const style = el.style
  const before = { callout: style.getPropertyValue('-webkit-touch-callout'), select: style.userSelect, webkitSelect: style.getPropertyValue('-webkit-user-select') }
  style.setProperty('-webkit-touch-callout', 'none')
  style.userSelect = 'none'
  style.setProperty('-webkit-user-select', 'none')

  el.addEventListener('pointerdown', onDown, true)
  el.addEventListener('contextmenu', onContextMenu, true)
  win.addEventListener('pointerdown', onAnyDown, true)
  win.addEventListener('pointermove', onMove, true)
  win.addEventListener('pointerup', onEnd, true)
  win.addEventListener('pointercancel', onEnd, true)
  win.addEventListener('click', onClick, true)
  return () => {
    cancel('uninstalled')
    stopSwallowing()
    el.removeEventListener('pointerdown', onDown, true)
    el.removeEventListener('contextmenu', onContextMenu, true)
    win.removeEventListener('pointerdown', onAnyDown, true)
    win.removeEventListener('pointermove', onMove, true)
    win.removeEventListener('pointerup', onEnd, true)
    win.removeEventListener('pointercancel', onEnd, true)
    win.removeEventListener('click', onClick, true)
    style.setProperty('-webkit-touch-callout', before.callout)
    style.userSelect = before.select
    style.setProperty('-webkit-user-select', before.webkitSelect)
  }
}
