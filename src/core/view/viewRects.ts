/**
 * Where the editor view and the camera view sit in the viewport area. Pure rectangle maths: CSS pixels in, device pixels out.
 * Rectangles are counted from the top left of the viewport area (the canvas), x to the right and y down.
 */

/** Editor: the editor view alone. Camera: the active camera's view alone. Split: both. */
export type ViewLayout = 'editor' | 'camera' | 'split'

export type Rect = { x: number; y: number; width: number; height: number }

/** The viewport area's width (CSS px) from which split puts the two views side by side; narrower, they are stacked. */
export const SIDE_BY_SIDE_MIN_WIDTH = 1024

export type LayoutRects = {
  /** The editor view, or null when the layout has none. */
  editor: Rect | null
  /** The camera view (with its bars), or null when the layout has none. */
  camera: Rect | null
  arrangement: 'single' | 'side-by-side' | 'stacked'
}

/**
 * The views' rectangles in CSS pixels for a viewport area `width` by `height`. Split divides it in halves: side by side (editor left,
 * camera right) when the area is at least `SIDE_BY_SIDE_MIN_WIDTH` wide, otherwise stacked with the camera view on top.
 */
export function layoutRects(layout: ViewLayout, width: number, height: number): LayoutRects {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  const all = { x: 0, y: 0, width: w, height: h }
  if (layout === 'editor') return { editor: all, camera: null, arrangement: 'single' }
  if (layout === 'camera') return { editor: null, camera: all, arrangement: 'single' }
  if (w >= SIDE_BY_SIDE_MIN_WIDTH) {
    const half = w / 2
    return { editor: { x: 0, y: 0, width: half, height: h }, camera: { x: half, y: 0, width: w - half, height: h }, arrangement: 'side-by-side' }
  }
  const half = h / 2
  return { editor: { x: 0, y: half, width: w, height: h - half }, camera: { x: 0, y: 0, width: w, height: half }, arrangement: 'stacked' }
}

/**
 * A CSS-pixel rectangle in device pixels: each edge is multiplied by the pixel ratio once and rounded, then clamped to the drawing buffer
 * (`bufferWidth` by `bufferHeight`). Rounding edges rather than sizes means rectangles that share an edge in CSS pixels share it in device
 * pixels: they never overlap and never leave a gap.
 */
export function toDevicePixels(rect: Rect, pixelRatio: number, bufferWidth: number, bufferHeight: number): Rect {
  const edge = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v * pixelRatio)))
  const x0 = edge(rect.x, bufferWidth)
  const y0 = edge(rect.y, bufferHeight)
  const x1 = edge(rect.x + rect.width, bufferWidth)
  const y1 = edge(rect.y + rect.height, bufferHeight)
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
}

/**
 * The sensor gate inside a rectangle (whole pixels): the largest rectangle of the given aspect (width / height) that fits, centred.
 * One side fills the rectangle; the other is rounded to the nearest pixel (at least 1). Bars fill the rest.
 */
export function fitGate(rect: Rect, aspect: number): Rect {
  const { width: w, height: h } = rect
  let width: number
  let height: number
  if (w <= 0 || h <= 0) {
    width = 0
    height = 0
  } else if (w / h > aspect) {
    height = h
    width = Math.min(w, Math.max(1, Math.round(h * aspect)))
  } else {
    width = w
    height = Math.min(h, Math.max(1, Math.round(w / aspect)))
  }
  return { x: rect.x + Math.floor((w - width) / 2), y: rect.y + Math.floor((h - height) / 2), width, height }
}

export type ViewRectsInput = {
  layout: ViewLayout
  /** The viewport area (the canvas) in CSS pixels. */
  cssWidth: number
  cssHeight: number
  pixelRatio: number
  /** The canvas's drawing buffer in device pixels. */
  bufferWidth: number
  bufferHeight: number
  /** The active camera's sensor width / height, or null when there is no active camera. */
  sensorAspect: number | null
}

export type ViewRects = {
  arrangement: LayoutRects['arrangement']
  /** In device pixels, from the top left of the drawing buffer. */
  editor: Rect | null
  camera: Rect | null
  /** The sensor gate inside the camera rectangle; null without a camera rectangle or without an active camera. */
  gate: Rect | null
}

/** Every rectangle a frame is drawn in, in device pixels. */
export function viewRects(input: ViewRectsInput): ViewRects {
  const css = layoutRects(input.layout, input.cssWidth, input.cssHeight)
  const device = (r: Rect | null) => (r ? toDevicePixels(r, input.pixelRatio, input.bufferWidth, input.bufferHeight) : null)
  const editor = device(css.editor)
  const camera = device(css.camera)
  const gate = camera && input.sensorAspect !== null && input.sensorAspect > 0 ? fitGate(camera, input.sensorAspect) : null
  return { arrangement: css.arrangement, editor, camera, gate }
}
