import { useEffect, useMemo } from 'react'
import { debugNote } from './debugNote'

/**
 * Keeps each editor control (the gizmo's TransformControls, the orbit's OrbitControls) to the pointers of its own gesture, and keeps the
 * control's idea of those pointers the same as ours.
 *
 * three-stdlib's controls follow moves and releases on the document with no pointer id check: once a drag or orbit has started, any
 * pointer's `pointermove` moves it and any pointer's `pointerup` ends it. A finger on the toolbar, the inspector or the hierarchy, or a
 * second finger in the editor view, could therefore end a gizmo drag half way and commit it, make the orbit jump, or stop it with the finger
 * still down. The controls are not changed; they are given an element of our own instead (`gestureElement`), which stands for the real one:
 *
 * - **Presses.** A press on the element is passed to the control, unless the gesture is not `shared` (the gizmo: a drag follows one
 *   pointer) and another pointer owns it. The pointer then belongs to the gesture only if the control took it up (`tookUp`, asked right
 *   after: the gizmo started a drag, that is a handle was hit; the orbit was enabled, so it tracks the pointer). A press that hits no handle
 *   (a resting palm, a finger orbiting) owns nothing, so a later pen, mouse or finger can still grab a handle, in any order.
 * - **Moves** the control listens for on the document are passed on only for pointers of the gesture.
 * - **Releases and cancels** reach the control only through the stand-in's own listeners on the real document (capture phase, so nothing on
 *   the page can stop them first): a pointerup or pointercancel of a pointer of the gesture is always given to the control's release
 *   listener, and the pointer leaves the gesture; any other is never given to it. TransformControls has no cancel listener of its own: a
 *   cancelled gizmo drag now ends as a release would (committed up to there, one undo step, the orbit back on).
 * - **A release that never comes.** A primary press (no other pointer of its kind is down) ends the gesture's part of every pointer of that
 *   kind still recorded, through the control's release listener as if it had been released: the gizmo commits the stale drag, the orbit
 *   forgets the pointer (it would otherwise go on treating the next finger as the second of a pinch). This is done once per press, before
 *   the first of the control's press listeners: with more than one (React StrictMode makes a second, discarded TransformControls in
 *   development, connected after the kept one), a later listener would otherwise take the pointer the first had just taken up for a stale
 *   one, and end the gizmo drag its own press started.
 * - **The window losing focus ends nothing.** On a tablet a notification, Slide Over or Split View can take the focus while the finger stays
 *   down and goes on moving, and its release then still arrives (pointer events are not tied to focus); when the system really takes the
 *   touch the browser sends pointercancel, which ends the gesture as above. A release lost for good is covered by the primary-press rule.
 *
 * - **Dropping a pointer.** `dropGesturePointer(id)` (a press-and-hold, see hold.ts) ends the part every attached gesture has in pointer
 *   `id` now, as a release that never came is ended (the control's release listener, with a synthetic cancel), after the gesture's own
 *   `onDrop` (the orbit puts the view back where the press found it, the gizmo the object): the rest of that pointer's life moves and ends
 *   nothing. A gesture that does not own the pointer is untouched.
 *
 * Everything else (the mouse hovering the gizmo's handles, the wheel, the context menu, sizes, style) goes to the real element unchanged.
 * The document listeners are added by `attach` and removed by the function it returns (`useGestureElement` does both in one effect).
 * Viewport stops pointers that went down outside the editor view before any of this sees them.
 */
export type GestureOptions = {
  /** Whether a press is passed on while another pointer belongs to the gesture (the orbit, for its pinch: yes; the gizmo: no). */
  shared: boolean
  /** Asked right after a press reached the control: whether the control took it up (the pointer then belongs to the gesture). */
  tookUp: () => boolean
  /** Called with a pointer of the gesture that `dropGesturePointer` drops, before the control is given its release. */
  onDrop?: (pointerId: number) => void
  /** What the on-device event log calls the gesture (`?debug`, see debugNote.ts). */
  name?: string
}

export type GestureStandIn = {
  /** The element to give the control (`connect`, or its constructor). */
  element: HTMLElement
  /** Starts following releases and cancels on the real document; returns the function that stops. */
  attach(): () => void
}

type Listener = EventListenerOrEventListenerObject
type Pointer = { type: string; x: number; y: number }

/** The drop functions of the attached stand-ins. */
const attached = new Set<(pointerId: number) => void>()

/** Ends every attached gesture's part in pointer `pointerId` now, as if it had been released (see above). */
export function dropGesturePointer(pointerId: number): void {
  for (const drop of [...attached]) drop(pointerId)
}

const call = (fn: Listener, e: Event) => (typeof fn === 'function' ? fn(e) : fn.handleEvent(e))

/** What a control receives as the release of a pointer whose own release never came. */
function syntheticRelease(id: number, p: Pointer): PointerEvent {
  return { type: 'pointercancel', pointerId: id, pointerType: p.type, isPrimary: false, button: 0, buttons: 0, clientX: p.x, clientY: p.y, pageX: p.x, pageY: p.y } as unknown as PointerEvent
}

export function gestureElement(element: HTMLElement, options: GestureOptions): GestureStandIn {
  const doc = element.ownerDocument
  const name = options.name ?? 'gesture'
  /** The pointers of the gesture, with their type and last position. */
  const owned = new Map<number, Pointer>()
  /** The control's own listeners, by target and type, as it registered them; and the wrapped ones on the real targets. */
  const registered = { element: new Map<string, Set<Listener>>(), document: new Map<string, Set<Listener>>() }
  const wrappers = new WeakMap<Listener, Map<string, EventListener>>()
  /** The presses whose stale pointers have been ended already (a press reaches every press listener of the control). */
  const pressesSeen = new WeakSet<Event>()

  /** Gives the control the release of pointer `id` (its document pointerup listener, else its element pointercancel listener). */
  const release = (id: number, e: PointerEvent | null) => {
    const p = owned.get(id)
    if (!p) return
    owned.delete(id)
    debugNote(name, e ? `released (${e.type})` : 'released (dropped or stale)', () => ({ pointerId: id }))
    const fns = registered.document.get('pointerup')?.size ? registered.document.get('pointerup')! : (registered.element.get('pointercancel') ?? new Set<Listener>())
    const event = e ?? syntheticRelease(id, p)
    for (const fn of [...fns]) call(fn, event)
  }

  const onPress = (fn: Listener) => (e: Event) => {
    const pe = e as PointerEvent
    if (pe.isPrimary && !pressesSeen.has(e)) for (const [id, p] of [...owned]) if (p.type === pe.pointerType) release(id, null)
    pressesSeen.add(e)
    if (!options.shared && owned.size > 0) return debugNote(name, 'press not passed on (another pointer owns the gesture)', () => ({ pointerId: pe.pointerId, owned: [...owned.keys()] }))
    call(fn, e)
    const took = options.tookUp()
    debugNote(name, took ? 'press taken up' : 'press not taken up', () => ({ pointerId: pe.pointerId, type: pe.pointerType, x: pe.clientX, y: pe.clientY }))
    if (took) owned.set(pe.pointerId, { type: pe.pointerType, x: pe.clientX, y: pe.clientY })
  }
  const onMove = (fn: Listener) => (e: Event) => {
    const pe = e as PointerEvent
    const p = owned.get(pe.pointerId)
    if (!p) return
    p.x = pe.clientX
    p.y = pe.clientY
    call(fn, e)
  }
  /** Releases and cancels come through `attach`'s listeners, never straight from the page. */
  const never = () => () => {}

  const wrapperFor = (where: 'element' | 'document', type: string): ((fn: Listener) => EventListener) | null => {
    if (where === 'element') return type === 'pointerdown' ? onPress : type === 'pointercancel' || type === 'pointerup' ? never : null
    return type === 'pointermove' ? onMove : type === 'pointerup' || type === 'pointercancel' ? never : null
  }
  const target = (where: 'element' | 'document', real: EventTarget) => ({
    addEventListener(type: string, fn: Listener | null, o?: AddEventListenerOptions | boolean): void {
      if (!fn) return
      const wrap = wrapperFor(where, type)
      if (!wrap) return real.addEventListener(type, fn, o)
      let byKey = wrappers.get(fn)
      if (!byKey) wrappers.set(fn, (byKey = new Map()))
      const key = `${where}:${type}`
      let w = byKey.get(key)
      if (!w) byKey.set(key, (w = wrap(fn)))
      let set = registered[where].get(type)
      if (!set) registered[where].set(type, (set = new Set()))
      set.add(fn)
      real.addEventListener(type, w, o)
    },
    removeEventListener(type: string, fn: Listener | null, o?: EventListenerOptions | boolean): void {
      if (!fn) return
      const w = wrappers.get(fn)?.get(`${where}:${type}`)
      registered[where].get(type)?.delete(fn)
      real.removeEventListener(type, w ?? fn, o)
    },
  })

  const standIn = {
    ...target('element', element),
    ownerDocument: target('document', doc),
    get style() {
      return element.style
    },
    get clientWidth() {
      return element.clientWidth
    },
    get clientHeight() {
      return element.clientHeight
    },
    getBoundingClientRect: () => element.getBoundingClientRect(),
    setPointerCapture: (id: number) => element.setPointerCapture(id),
    // OrbitControls releases the capture of the last pointer it tracked, which may not be captured (a release that never came).
    releasePointerCapture: (id: number) => {
      try {
        element.releasePointerCapture(id)
      } catch {
        // not captured: nothing to release
      }
    },
    hasPointerCapture: (id: number) => element.hasPointerCapture(id),
  }

  return {
    element: standIn as unknown as HTMLElement,
    attach() {
      const ended = (e: Event) => release((e as PointerEvent).pointerId, e as PointerEvent)
      const drop = (id: number) => {
        if (!owned.has(id)) return
        debugNote(name, 'dropped by a hold', () => ({ pointerId: id }))
        options.onDrop?.(id)
        release(id, null)
      }
      doc.addEventListener('pointerup', ended, true)
      doc.addEventListener('pointercancel', ended, true)
      attached.add(drop)
      return () => {
        attached.delete(drop)
        doc.removeEventListener('pointerup', ended, true)
        doc.removeEventListener('pointercancel', ended, true)
      }
    },
  }
}

/**
 * The stand-in for `element`, made once per element (and `shared`, `tookUp`, `onDrop`: pass stable functions), with its document listeners added and
 * removed in one effect (StrictMode mounts twice in development: exactly one set stays).
 */
export function useGestureElement(element: HTMLElement, shared: boolean, tookUp: () => boolean, onDrop?: (pointerId: number) => void, name?: string): HTMLElement {
  const gesture = useMemo(() => gestureElement(element, { shared, tookUp, onDrop, name }), [element, shared, tookUp, onDrop, name])
  useEffect(() => gesture.attach(), [gesture])
  return gesture.element
}
