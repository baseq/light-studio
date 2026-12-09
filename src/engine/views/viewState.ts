import type { Rect, ViewRects } from '../../core/view/viewRects'

/** One tile of the camera grid: the camera it shows, its cell and the sensor gate inside it. */
export type LiveTile = { cameraId: string; rect: Rect; gate: Rect }

/**
 * Where the views were drawn in the last frame, for what lives outside the render loop: pointer input (which only acts in the editor
 * view), the DOM overlays over the camera view, and the browser tests. Set by the view renderer when the rectangles change.
 */
export type LiveViews = {
  /** Device pixels, from the top left of the drawing buffer (see `viewRects`). */
  device: ViewRects
  /** The same rectangles in CSS pixels, from the top left of the canvas (the legend: the false-colour legend's, when it is shown). */
  css: { editor: Rect | null; camera: Rect | null; gate: Rect | null; legend: Rect | null; stripWidth?: number | null }
  arrangement: ViewRects['arrangement']
  /** In the inset arrangement, the small view, drawn over the large one; null (or absent) otherwise. */
  inset?: 'editor' | 'camera' | null
  /** The camera the single camera view (the gate) shows; null (or absent) with none, or with a grid. */
  cameraId?: string | null
  /** The camera grid's tiles in CSS pixels, in order; null (or absent) without a grid. */
  tiles?: LiveTile[] | null
  /** The same tiles in device pixels. */
  deviceTiles?: LiveTile[] | null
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

/**
 * The live views for device rectangles at a pixel ratio: `cameraId` the camera the single camera view shows, `tileCameraIds` the cameras of
 * the grid's tiles in order (when `device` has tiles).
 */
export function liveViewsOf(device: ViewRects, pixelRatio: number, cameraId: string | null = null, tileCameraIds: readonly string[] = []): LiveViews {
  const deviceTiles = device.tiles ? device.tiles.map((t, i) => ({ cameraId: tileCameraIds[i] ?? '', rect: t.rect, gate: t.gate })) : null
  return {
    device,
    css: { editor: cssOf(device.editor, pixelRatio), camera: cssOf(device.camera, pixelRatio), gate: cssOf(device.gate, pixelRatio), legend: cssOf(device.legend?.rect ?? null, pixelRatio), stripWidth: device.stripWidth != null ? device.stripWidth / pixelRatio : null },
    arrangement: device.arrangement,
    inset: device.inset ?? null,
    cameraId: device.tiles ? null : cameraId,
    tiles: deviceTiles ? deviceTiles.map((t) => ({ cameraId: t.cameraId, rect: cssOf(t.rect, pixelRatio)!, gate: cssOf(t.gate, pixelRatio)! })) : null,
    deviceTiles,
    pixelRatio,
  }
}

const sameRect = (p: Rect | null, q: Rect | null) => (p === null || q === null ? p === q : p.x === q.x && p.y === q.y && p.width === q.width && p.height === q.height)

/** True when two sets of rectangles are the same. */
export function sameRects(a: ViewRects, b: ViewRects): boolean {
  const ta = a.tiles ?? null
  const tb = b.tiles ?? null
  const tiles = ta === null || tb === null ? ta === tb : ta.length === tb.length && ta.every((t, i) => sameRect(t.rect, tb[i]!.rect) && sameRect(t.gate, tb[i]!.gate))
  return (
    a.arrangement === b.arrangement &&
    a.inset === b.inset &&
    sameRect(a.editor, b.editor) &&
    sameRect(a.camera, b.camera) &&
    sameRect(a.gate, b.gate) &&
    sameRect(a.legend?.rect ?? null, b.legend?.rect ?? null) &&
    a.legend?.placement === b.legend?.placement &&
    (a.stripWidth ?? null) === (b.stripWidth ?? null) &&
    tiles
  )
}

/** True when the live views show the same cameras where `cameraId` and `tileCameraIds` say. */
export function sameCameras(live: LiveViews, cameraId: string | null, tileCameraIds: readonly string[]): boolean {
  if (live.tiles) return live.tiles.length === tileCameraIds.length && live.tiles.every((t, i) => t.cameraId === tileCameraIds[i])
  return (live.cameraId ?? null) === cameraId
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

/**
 * True when a page point is in the visible part of the editor view (with no views measured yet, the whole canvas is the editor view): inside
 * its rectangle and, when the camera view is the inset drawn over it, not inside the camera view.
 */
export function inEditorView(clientX: number, clientY: number, canvas: { left: number; top: number; width: number; height: number }): boolean {
  const p = editorPointer(clientX, clientY, canvas)
  if (p === null || p.x < -1 || p.x > 1 || p.y < -1 || p.y > 1) return false
  const views = current
  const over = views && views.inset === 'camera' ? views.css.camera : null
  if (!over) return true
  const x = clientX - canvas.left
  const y = clientY - canvas.top
  return !(x >= over.x && x <= over.x + over.width && y >= over.y && y <= over.y + over.height)
}

/** The editor view's rectangle on the page (CSS px), given the canvas's page rectangle: the whole canvas before the views are measured; null with no editor view. */
export function editorRectOnPage(canvas: { left: number; top: number; width: number; height: number }): Rect | null {
  const views = current
  const editor = views ? views.css.editor : { x: 0, y: 0, width: canvas.width, height: canvas.height }
  return editor ? { x: canvas.left + editor.x, y: canvas.top + editor.y, width: editor.width, height: editor.height } : null
}

/** The camera view's rectangle on the page (CSS px) when it is the inset drawn over the editor view; null otherwise. */
export function cameraInsetOnPage(canvas: { left: number; top: number }): Rect | null {
  const views = current
  const c = views && views.inset === 'camera' ? views.css.camera : null
  return c ? { x: canvas.left + c.x, y: canvas.top + c.y, width: c.width, height: c.height } : null
}
