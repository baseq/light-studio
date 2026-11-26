/**
 * Keeps each editor control (the gizmo's TransformControls, the orbit's OrbitControls) to the pointers that started its gesture.
 *
 * three-stdlib's controls follow moves and releases on the document with no pointer id check: once a drag or orbit has started, any
 * pointer's `pointermove` moves it and any pointer's `pointerup` ends it. A finger on the toolbar, the inspector or the hierarchy (a tap on
 * Undo or Snap with the other hand, a thumb resting on the inspector) or a second finger in the editor view could therefore end a gizmo drag
 * half way and commit it, make the orbit jump, or set the orbit to no state while the finger is still down. The controls are not changed;
 * they are given an element of our own instead (`gestureElement`), which stands for the real one and passes them every listener's events
 * except those of pointers that are not part of their gesture:
 *
 * - a press on the element starts or joins the gesture. Policy 'single' (the gizmo): the first press owns the gesture; another pointer's
 *   press while it is down is not passed on (a drag follows one finger). Policy 'multi' (the orbit): every press on the element joins (its
 *   own two-finger pinch and pan), which is exactly the set of pointers OrbitControls tracks.
 * - moves, releases and cancels the controls listen for, on the document or on the element, are passed on only for pointers of the gesture;
 *   a release or cancel ends that pointer's part.
 * - a primary press (no other pointer of its kind is down, so any of that kind still recorded lost its release) and the window losing
 *   focus forget the pointers recorded, so a lost release never locks a control.
 *
 * Everything else (the mouse hovering the gizmo's handles, the wheel, the context menu, sizes, style) goes to the real element unchanged.
 * Viewport stops pointers that went down outside the editor view before any of this sees them.
 */
export type GesturePolicy = 'single' | 'multi'

type Listener = EventListenerOrEventListenerObject

/** The decisions for one control: which pointers are part of its gesture. */
export function createGestureFilter(policy: GesturePolicy) {
  /** Pointer id to pointer type, for the pointers of the gesture. */
  const owned = new Map<number, string>()
  /** One decision per event: every listener of the control sees the same (a release ends the pointer's part once). */
  const decided = new WeakMap<Event, boolean>()
  const decide = (e: Event, f: () => boolean): boolean => {
    const known = decided.get(e)
    if (known !== undefined) return known
    const pass = f()
    decided.set(e, pass)
    return pass
  }
  return {
    /** A press on the element: whether the control sees it. */
    press(e: PointerEvent): boolean {
      return decide(e, () => {
        if (e.isPrimary) for (const [id, type] of owned) if (type === e.pointerType) owned.delete(id)
        if (policy === 'single' && owned.size > 0 && !owned.has(e.pointerId)) return false
        owned.set(e.pointerId, e.pointerType)
        return true
      })
    },
    /** A move, release or cancel: whether the control sees it. A release or cancel ends the pointer's part in the gesture. */
    follow(e: PointerEvent): boolean {
      return decide(e, () => {
        const pass = owned.has(e.pointerId)
        if (e.type === 'pointerup' || e.type === 'pointercancel') owned.delete(e.pointerId)
        return pass
      })
    },
    /** The window lost focus: releases may never arrive. */
    forget(): void {
      owned.clear()
    },
  }
}

type GestureFilter = ReturnType<typeof createGestureFilter>

const FOLLOWED = new Set(['pointermove', 'pointerup', 'pointercancel'])

/** Listeners registered through a stand-in, wrapped once each (so adding the same listener twice stays one, and removing finds it). */
function listenerTarget(target: EventTarget, wrapFor: (type: string) => ((e: PointerEvent) => boolean) | null) {
  const wrapped = new Map<string, WeakMap<object, EventListener>>()
  const lookup = (type: string, fn: Listener): EventListener | null => {
    const test = wrapFor(type)
    if (!test) return null
    let byFn = wrapped.get(type)
    if (!byFn) wrapped.set(type, (byFn = new WeakMap()))
    let w = byFn.get(fn)
    if (!w) {
      w = (e: Event) => {
        if (!test(e as PointerEvent)) return
        if (typeof fn === 'function') fn(e)
        else fn.handleEvent(e)
      }
      byFn.set(fn, w)
    }
    return w
  }
  return {
    addEventListener(type: string, fn: Listener | null, options?: AddEventListenerOptions | boolean): void {
      if (fn) target.addEventListener(type, lookup(type, fn) ?? fn, options)
    },
    removeEventListener(type: string, fn: Listener | null, options?: EventListenerOptions | boolean): void {
      if (fn) target.removeEventListener(type, lookup(type, fn) ?? fn, options)
    },
  }
}

/**
 * A stand-in for `element` to give three-stdlib's TransformControls or OrbitControls (`connect`, or the constructor): it has what they use
 * of an element (listeners, `ownerDocument` for theirs on the document, `style`, size, `getBoundingClientRect`, pointer capture), with the
 * pointer filter of `policy` in front of their pointer listeners. `dispose` removes the window-focus listener.
 */
export function gestureElement(element: HTMLElement, policy: GesturePolicy): { element: HTMLElement; filter: GestureFilter; dispose(): void } {
  const filter = createGestureFilter(policy)
  const doc = element.ownerDocument
  const onElement = listenerTarget(element, (type) => (type === 'pointerdown' ? filter.press : type === 'pointercancel' ? filter.follow : null))
  const onDocument = listenerTarget(doc, (type) => (FOLLOWED.has(type) ? filter.follow : null))
  const view = doc.defaultView
  const forget = () => filter.forget()
  view?.addEventListener('blur', forget)
  const standIn = {
    ...onElement,
    ownerDocument: onDocument,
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
    releasePointerCapture: (id: number) => element.releasePointerCapture(id),
    hasPointerCapture: (id: number) => element.hasPointerCapture(id),
  }
  return { element: standIn as unknown as HTMLElement, filter, dispose: () => view?.removeEventListener('blur', forget) }
}
