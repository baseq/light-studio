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
  /** Room the false-colour legend needs beside the gate (CSS px), or null (absent) when no legend is shown. */
  legend?: LegendSize | null
}

/**
 * The false-colour legend's two shapes, in CSS pixels: a column (`side`) for a bar beside the gate, and a strip `strip` px tall, as wide as the
 * camera view, for under it.
 */
export type LegendSize = { side: { width: number; height: number }; strip: number }

/**
 * The false-colour legend's room for a table of `bands` bands (CSS px): the strip holds the bands in one row (a swatch, the name and the
 * range each) over a line of help; the column holds a row per band, then the help.
 */
export function falseColourLegendSize(bands: number): LegendSize {
  return { side: { width: 184, height: 24 + bands * 22 + 72 }, strip: 64 }
}

/** Where the legend sits: under the gate (a strip) or beside it (a column). */
export type LegendRect = { rect: Rect; placement: 'below' | 'side' }

export type ViewRects = {
  arrangement: LayoutRects['arrangement']
  /** In device pixels, from the top left of the drawing buffer. */
  editor: Rect | null
  camera: Rect | null
  /** The sensor gate inside the camera rectangle; null without a camera rectangle or without an active camera. */
  gate: Rect | null
  /** The false-colour legend inside the camera rectangle, never over the gate; null when none is asked for or there is no gate (absent: none). */
  legend?: LegendRect | null
}

/**
 * The gate and the legend in a camera rectangle (device pixels; the legend's sizes in CSS px at `pixelRatio`). Under the gate when the bar
 * below it has room for the strip; else beside it when a side bar has room for the column; else the gate is fitted to the rectangle less the
 * strip's height, and gate and strip are centred together. The legend never covers the gate.
 */
export function fitGateAndLegend(camera: Rect, aspect: number, legend: LegendSize, pixelRatio: number): { gate: Rect; legend: LegendRect } {
  const strip = Math.ceil(legend.strip * pixelRatio)
  const sideWidth = Math.ceil(legend.side.width * pixelRatio)
  const sideHeight = Math.ceil(legend.side.height * pixelRatio)
  const gate = fitGate(camera, aspect)
  const below = camera.y + camera.height - (gate.y + gate.height)
  if (below >= strip) return { gate, legend: { rect: { x: camera.x, y: gate.y + gate.height, width: camera.width, height: strip }, placement: 'below' } }
  const right = camera.x + camera.width - (gate.x + gate.width)
  if (right >= sideWidth && camera.height >= sideHeight) {
    const rect = { x: gate.x + gate.width + Math.floor((right - sideWidth) / 2), y: camera.y + Math.floor((camera.height - sideHeight) / 2), width: sideWidth, height: sideHeight }
    return { gate, legend: { rect, placement: 'side' } }
  }
  const room = Math.min(strip, camera.height)
  const fitted = fitGate({ x: camera.x, y: camera.y, width: camera.width, height: camera.height - room }, aspect)
  const y = camera.y + Math.floor((camera.height - fitted.height - room) / 2)
  const shrunk = { ...fitted, y }
  return { gate: shrunk, legend: { rect: { x: camera.x, y: y + shrunk.height, width: camera.width, height: room }, placement: 'below' } }
}

/** Every rectangle a frame is drawn in, in device pixels. */
export function viewRects(input: ViewRectsInput): ViewRects {
  const css = layoutRects(input.layout, input.cssWidth, input.cssHeight)
  const device = (r: Rect | null) => (r ? toDevicePixels(r, input.pixelRatio, input.bufferWidth, input.bufferHeight) : null)
  const editor = device(css.editor)
  const camera = device(css.camera)
  const aspect = input.sensorAspect
  if (!camera || aspect === null || !(aspect > 0)) return { arrangement: css.arrangement, editor, camera, gate: null, legend: null }
  if (!input.legend) return { arrangement: css.arrangement, editor, camera, gate: fitGate(camera, aspect), legend: null }
  const fitted = fitGateAndLegend(camera, aspect, input.legend, input.pixelRatio)
  return { arrangement: css.arrangement, editor, camera, gate: fitted.gate, legend: fitted.legend }
}
