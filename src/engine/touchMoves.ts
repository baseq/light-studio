/**
 * Cancels every touch move inside `el` (the viewport). Returns the function that stops it.
 *
 * The viewport handles every touch itself (orbit, gizmo, taps) and already refuses browser pans and zooms with `touch-action: none`. That
 * is not enough for Chromium: it still makes a fling of a drag released while moving, and a touch that goes down while a fling runs only
 * stops the fling, so a tap anywhere on the page shortly after lifting the finger (from about a frame after; up to about 180 ms on a plain
 * page) made pointerdown and pointerup but no click. A quick tap on Undo after flicking a gizmo handle did nothing. A cancelled touch move makes no scroll and so no
 * fling. Pointer events are dispatched before the touch events and are not affected, nor is the click of a tap that wobbles a little.
 *
 * The listener must not be passive: a passive listener's preventDefault is ignored.
 */
export function consumeTouchMoves(el: HTMLElement): () => void {
  const consume = (e: TouchEvent) => {
    if (e.cancelable) e.preventDefault()
  }
  el.addEventListener('touchmove', consume, { passive: false })
  return () => el.removeEventListener('touchmove', consume)
}
