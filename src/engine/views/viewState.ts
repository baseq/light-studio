import type { Rect, ViewRects } from '../../core/view/viewRects'

/**
 * Where the views were drawn in the last frame, for what lives outside the render loop: pointer input (which only acts in the editor
 * view), the DOM overlays over the camera view, and the browser tests. Set by the view renderer when the rectangles change.
 */
export type LiveViews = {
  /** Device pixels, from the top left of the drawing buffer (see `viewRects`). */
  device: ViewRects
  /** The same rectangles in CSS pixels, from the top left of the canvas (the legend: the false-colour legend's, when it is shown). */
  css: { editor: Rect | null; camera: Rect | null; gate: Rect | null; legend: Rect | null }
  arrangement: ViewRects['arrangement']
  pixelRatio: number
}

let current: LiveViews | null = null
const listeners = new Set<() => void>()

/** The rectangles of the last frame, or null before the first. */
export function liveViews(): LiveViews | null {
  return current
}

/** Called by the view renderer when the rectangles change (not every frame). */
export function setLiveViews(next: LiveViews | null): void {
  current = next
  for (const l of listeners) l()
}

export function subscribeLiveViews(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const cssOf = (r: Rect | null, ratio: number): Rect | null => (r ? { x: r.x / ratio, y: r.y / ratio, width: r.width / ratio, height: r.height / ratio } : null)

/** The live views for device rectangles at a pixel ratio. */
export function liveViewsOf(device: ViewRects, pixelRatio: number): LiveViews {
  return {
    device,
    css: { editor: cssOf(device.editor, pixelRatio), camera: cssOf(device.camera, pixelRatio), gate: cssOf(device.gate, pixelRatio), legend: cssOf(device.legend?.rect ?? null, pixelRatio) },
    arrangement: device.arrangement,
    pixelRatio,
  }
}

/** True when two sets of rectangles are the same. */
export function sameRects(a: ViewRects, b: ViewRects): boolean {
  const eq = (p: Rect | null, q: Rect | null) => (p === null || q === null ? p === q : p.x === q.x && p.y === q.y && p.width === q.width && p.height === q.height)
  return (
    a.arrangement === b.arrangement &&
    eq(a.editor, b.editor) &&
    eq(a.camera, b.camera) &&
    eq(a.gate, b.gate) &&
    eq(a.legend?.rect ?? null, b.legend?.rect ?? null) &&
    a.legend?.placement === b.legend?.placement
  )
}

/**
 * Where a pointer at page coordinates (`clientX`, `clientY`) is in the editor view, in normalised device coordinates (-1 to 1 across the
 * editor rectangle, y up), given the canvas's page rectangle. Null when there is no editor view. Points outside the rectangle give values
 * beyond -1..1 (a drag that leaves the editor view keeps working).
 */
export function editorPointer(clientX: number, clientY: number, canvas: { left: number; top: number; width: number; height: number }): { x: number; y: number } | null {
  const views = current
  const editor = views ? views.css.editor : { x: 0, y: 0, width: canvas.width, height: canvas.height }
  if (!editor || editor.width <= 0 || editor.height <= 0) return null
  return {
    x: ((clientX - canvas.left - editor.x) / editor.width) * 2 - 1,
    y: -((clientY - canvas.top - editor.y) / editor.height) * 2 + 1,
  }
}

/** True when a page point is inside the editor view (with no views measured yet, the whole canvas is the editor view). */
export function inEditorView(clientX: number, clientY: number, canvas: { left: number; top: number; width: number; height: number }): boolean {
  const p = editorPointer(clientX, clientY, canvas)
  return p !== null && p.x >= -1 && p.x <= 1 && p.y >= -1 && p.y <= 1
}

/** The editor view's rectangle on the page (CSS px), given the canvas's page rectangle: the whole canvas before the views are measured; null with no editor view. */
export function editorRectOnPage(canvas: { left: number; top: number; width: number; height: number }): Rect | null {
  const views = current
  const editor = views ? views.css.editor : { x: 0, y: 0, width: canvas.width, height: canvas.height }
  return editor ? { x: canvas.left + editor.x, y: canvas.top + editor.y, width: editor.width, height: editor.height } : null
}
