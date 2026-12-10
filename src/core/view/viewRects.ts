/**
 * Where the editor view and the camera view sit in the viewport area. Pure rectangle maths: CSS pixels in, device pixels out.
 * Rectangles are counted from the top left of the viewport area (the canvas), x to the right and y down.
 */

/**
 * Editor: the editor view alone. Camera: the camera view alone. Split: both, halves. Inset (M3 Task 6, the Camera stage): one view fills the
 * area and the other sits small in its bottom left corner (the camera view large unless swapped).
 */
export type ViewLayout = 'editor' | 'camera' | 'split' | 'inset'

export type Rect = { x: number; y: number; width: number; height: number }

/** The viewport area's width (CSS px) from which split puts the two views side by side; narrower, they are stacked. */
export const SIDE_BY_SIDE_MIN_WIDTH = 1024

export type LayoutRects = {
  /** The editor view, or null when the layout has none. */
  editor: Rect | null
  /** The camera view (with its bars), or null when the layout has none. */
  camera: Rect | null
  arrangement: 'single' | 'side-by-side' | 'stacked' | 'inset'
  /** In the inset arrangement: which view is the small one, drawn last, over the large one (absent otherwise). */
  inset?: 'editor' | 'camera'
}

/** The inset's distance from the area's left and bottom edges (CSS px). */
export const INSET_MARGIN_PX = 16
/** The inset's width as a fraction of the area's; its height the same fraction of the area's height (the large view's aspect). */
export const INSET_WIDTH_FRACTION = 0.3

/**
 * The views' rectangles in CSS pixels for a viewport area `width` by `height`. Split divides it in halves: side by side (editor left,
 * camera right) when the area is at least `SIDE_BY_SIDE_MIN_WIDTH` wide, otherwise stacked with the camera view on top. Inset: the large
 * view fills the area, the small one is `INSET_WIDTH_FRACTION` of the area's width and of its height (the large view's aspect),
 * `INSET_MARGIN_PX` in from the left and bottom edges; the camera view is the large one unless `swapped`.
 *
 * `coveredBottom` (CSS px): how much of the area's bottom a bottom sheet covers. Every view it would hide lies above it: both split views,
 * the camera view alone or large, and the inset; only the editor view alone or large keeps the whole area (the 3D view pans its selection
 * clear instead: portrait-sheet design).
 */
export function layoutRects(layout: ViewLayout, width: number, height: number, swapped = false, coveredBottom = 0): LayoutRects {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  const hv = Math.max(0, h - Math.max(0, coveredBottom))
  const all = { x: 0, y: 0, width: w, height: h }
  const above = { x: 0, y: 0, width: w, height: hv }
  if (layout === 'editor') return { editor: all, camera: null, arrangement: 'single' }
  if (layout === 'camera') return { editor: null, camera: above, arrangement: 'single' }
  if (layout === 'inset') {
    // The small view has the large one's aspect: a fraction of its width and height.
    const large = swapped ? all : above
    const sw = large.width * INSET_WIDTH_FRACTION
    const sh = large.height * INSET_WIDTH_FRACTION
    const x = Math.min(INSET_MARGIN_PX, Math.max(0, w - sw))
    const y = Math.max(0, hv - INSET_MARGIN_PX - sh)
    const small = { x, y, width: sw, height: sh }
    return swapped ? { editor: all, camera: small, arrangement: 'inset', inset: 'camera' } : { editor: small, camera: above, arrangement: 'inset', inset: 'editor' }
  }
  if (w >= SIDE_BY_SIDE_MIN_WIDTH) {
    const half = w / 2
    return { editor: { x: 0, y: 0, width: half, height: hv }, camera: { x: half, y: 0, width: w - half, height: hv }, arrangement: 'side-by-side' }
  }
  const half = hv / 2
  return { editor: { x: 0, y: half, width: w, height: hv - half }, camera: { x: 0, y: 0, width: w, height: half }, arrangement: 'stacked' }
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

/** The fewest and most cameras the camera grid shows (owner C1-9; the scene holds at most 4 cameras). */
export const GRID_MIN_CAMERAS = 2
export const GRID_MAX_CAMERAS = 4

/**
 * Whether the camera view shows a grid of every camera rather than one (owner C1-9): when it is shown on its own (the camera layout) or as
 * the large view of the inset, and the scene has 2 to 4 cameras. The inset's small camera view and split always show one camera.
 */
export function showsCameraGrid(layout: ViewLayout, swapped: boolean, cameras: number): boolean {
  if (cameras < GRID_MIN_CAMERAS || cameras > GRID_MAX_CAMERAS) return false
  return layout === 'camera' || (layout === 'inset' && !swapped)
}

/**
 * The grid's cells in a rectangle (whole pixels), row by row from the top left: 2 cameras side by side (halves), 3 or 4 in 2 x 2 (with 3,
 * the bottom right cell stays empty). Cells share their edges exactly: no gap, no overlap.
 */
export function gridCells(count: number, rect: Rect): Rect[] {
  const cols = count >= 2 ? 2 : 1
  const rows = count >= 3 ? 2 : 1
  const xs = cols === 1 ? [rect.x, rect.x + rect.width] : [rect.x, rect.x + Math.round(rect.width / 2), rect.x + rect.width]
  const ys = rows === 1 ? [rect.y, rect.y + rect.height] : [rect.y, rect.y + Math.round(rect.height / 2), rect.y + rect.height]
  const cells: Rect[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols && cells.length < count; c++) {
      cells.push({ x: xs[c]!, y: ys[r]!, width: xs[c + 1]! - xs[c]!, height: ys[r + 1]! - ys[r]! })
    }
  }
  return cells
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
  /** The inset layout with the editor large and the camera view small (absent: not swapped). */
  swapped?: boolean
  /**
   * The sensor aspects of the cameras a camera grid shows, in its order (absent or null: one camera). Used where the layout's camera view
   * shows a grid for that many cameras (`showsCameraGrid`), ignored elsewhere.
   */
  tileAspects?: readonly number[] | null
  /**
   * The visible scene area for a grid, as insets from the canvas's edges (CSS px): what the screen covers (its top bar, an open drawer).
   * The grid's tiles lie inside it and, when the editor is the inset, clear of it (`gridArea`). While the legend is shown, one camera's
   * picture and legend do too, and both keep above the bottom controls. Absent or null: the whole camera rectangle.
   */
  gridInsets?: GridInsets | null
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
  /**
   * The legend's measured room while it is not shown, so the width its strip would have is known before it is (`stripWidth`): the legend is
   * measured at that width, and showing it then lays out once. Ignored while `legend` is given.
   */
  legendRoom?: LegendSize | null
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

/**
 * How much of the canvas, from each edge, the screen covers (CSS px). `controls`: the height of the bottom controls' row (the Add button and
 * the Fine and Snap bar) above `bottom`, kept clear while the false-colour legend is shown (legend-clear design); absent: none.
 */
export type GridInsets = { top: number; right: number; bottom: number; left: number; controls?: number }

const contains = (a: Rect, b: Rect) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** The insets with the bottom controls' row added to the bottom, for while the legend is shown. */
const withControls = (i: GridInsets): GridInsets => ({ ...i, bottom: i.bottom + (i.controls ?? 0) })

/** The gap between the grid and the editor inset (CSS px). */
export const GRID_INSET_GAP_PX = 8

const gateArea = (area: Rect, aspects: readonly number[]) =>
  gridCells(aspects.length, area).reduce((sum, cell, i) => {
    const g = fitGate(cell, aspects[i]! > 0 ? aspects[i]! : 1)
    return sum + g.width * g.height
  }, 0)

/**
 * Where the camera grid lies (CSS px): the camera rectangle less what the screen covers (`insets`), and, when the editor inset (`editor`)
 * lies over that, either the part above it or the part right of it (`GRID_INSET_GAP_PX` clear), whichever shows more picture for these
 * tile aspects. Never empty: at least the camera rectangle's own corner.
 */
export function gridArea(camera: Rect, canvas: { width: number; height: number }, insets: GridInsets | null, editor: Rect | null, aspects: readonly number[]): Rect {
  const i = insets ?? { top: 0, right: 0, bottom: 0, left: 0 }
  const x0 = Math.max(camera.x, i.left)
  const y0 = Math.max(camera.y, i.top)
  const x1 = Math.min(camera.x + camera.width, canvas.width - i.right)
  const y1 = Math.min(camera.y + camera.height, canvas.height - i.bottom)
  const area = { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
  if (!editor || area.width <= 0 || area.height <= 0) return area
  const overlap = editor.x < x1 && x0 < editor.x + editor.width && editor.y < y1 && y0 < editor.y + editor.height
  if (!overlap) return area
  const aboveBottom = Math.min(y1, editor.y - GRID_INSET_GAP_PX)
  const above = { x: x0, y: y0, width: area.width, height: Math.max(0, aboveBottom - y0) }
  const rightLeft = Math.max(x0, editor.x + editor.width + GRID_INSET_GAP_PX)
  const right = { x: rightLeft, y: y0, width: Math.max(0, x1 - rightLeft), height: area.height }
  return gateArea(above, aspects) >= gateArea(right, aspects) ? above : right
}

/** One camera of the grid: its cell and the sensor gate inside it (device pixels). */
export type Tile = { rect: Rect; gate: Rect }

export type ViewRects = {
  arrangement: LayoutRects['arrangement']
  /** In the inset arrangement: which view is the small one (absent otherwise). */
  inset?: 'editor' | 'camera'
  /** The camera grid's tiles, one per camera in order, filling the camera rectangle (absent: one camera, in `gate`). */
  tiles?: Tile[]
  /** In device pixels, from the top left of the drawing buffer. */
  editor: Rect | null
  camera: Rect | null
  /** The sensor gate inside the camera rectangle; null without a camera rectangle, without an active camera, or with a grid (`tiles`). */
  gate: Rect | null
  /** The false-colour legend inside the camera rectangle, never over the gate; null when none is asked for or there is no gate (absent: none). */
  legend?: LegendRect | null
  /** The width of the legend's strip under the picture (device px), shown or as it would be shown; null (or absent) when it would be a column or none. */
  stripWidth?: number | null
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

/** Every rectangle a frame is drawn in, in device pixels, with the legend's strip width (shown, or as it would be: `legendRoom`). */
export function viewRects(input: ViewRectsInput): ViewRects {
  const rects = viewRectsOf(input)
  const legend = input.legend ? rects.legend : input.legendRoom ? viewRectsOf({ ...input, legend: input.legendRoom }).legend : null
  return { ...rects, stripWidth: legend && legend.placement === 'below' ? legend.rect.width : null }
}

function viewRectsOf(input: ViewRectsInput): ViewRects {
  const swapped = input.swapped === true
  const css = layoutRects(input.layout, input.cssWidth, input.cssHeight, swapped, input.gridInsets?.bottom ?? 0)
  const device = (r: Rect | null) => (r ? toDevicePixels(r, input.pixelRatio, input.bufferWidth, input.bufferHeight) : null)
  const editor = device(css.editor)
  const camera = device(css.camera)
  const base = { arrangement: css.arrangement, ...(css.inset ? { inset: css.inset } : {}), editor, camera }
  const aspects = input.tileAspects ?? null
  if (camera && aspects && showsCameraGrid(input.layout, swapped, aspects.length)) {
    // Inside the visible scene area, clear of the editor inset (CSS px, then device px); one legend for the whole grid: a strip under it.
    const insets = input.gridInsets && input.legend ? withControls(input.gridInsets) : (input.gridInsets ?? null)
    const visible = toDevicePixels(
      gridArea(css.camera!, { width: input.cssWidth, height: input.cssHeight }, insets, css.inset === 'editor' ? css.editor : null, aspects),
      input.pixelRatio,
      input.bufferWidth,
      input.bufferHeight,
    )
    const strip = input.legend ? Math.min(visible.height, Math.ceil(input.legend.strip * input.pixelRatio)) : 0
    const area = { ...visible, height: visible.height - strip }
    const tiles = gridCells(aspects.length, area).map((rect, i) => ({ rect, gate: fitGate(rect, aspects[i]! > 0 ? aspects[i]! : 1) }))
    const legend: LegendRect | null = input.legend ? { rect: { x: area.x, y: area.y + area.height, width: area.width, height: strip }, placement: 'below' } : null
    return { ...base, gate: null, legend, tiles }
  }
  const aspect = input.sensorAspect
  if (!camera || aspect === null || !(aspect > 0)) return { ...base, gate: null, legend: null }
  if (!input.legend) return { ...base, gate: fitGate(camera, aspect), legend: null }
  // On the stage screen (insets given), the picture and its legend fit the visible area as the grid does, also above the bottom controls,
  // so the legend is never under the Add button, the Fine and Snap bar, the drawer or the editor inset (legend-clear design).
  // Only when the legend would be covered there: a legend already clear (a column beside the gate in a wide view) leaves the picture as it is.
  const whole = fitGateAndLegend(camera, aspect, input.legend, input.pixelRatio)
  // Not for the camera as the small inset (views swapped): it sits bottom left, clear of the bottom controls, and is too small to refit.
  if (!input.gridInsets || css.inset === 'camera') return { ...base, gate: whole.gate, legend: whole.legend }
  const insets = withControls(input.gridInsets)
  const toDevice = (r: Rect) => toDevicePixels(r, input.pixelRatio, input.bufferWidth, input.bufferHeight)
  const open = toDevice({ x: insets.left, y: insets.top, width: input.cssWidth - insets.left - insets.right, height: input.cssHeight - insets.top - insets.bottom })
  const small = css.inset === 'editor' ? editor : null
  if (contains(open, whole.legend.rect) && !(small && overlaps(small, whole.legend.rect))) return { ...base, gate: whole.gate, legend: whole.legend }
  const area = toDevice(gridArea(css.camera!, { width: input.cssWidth, height: input.cssHeight }, insets, css.inset === 'editor' ? css.editor : null, [aspect]))
  const fitted = fitGateAndLegend(area, aspect, input.legend, input.pixelRatio)
  return { ...base, gate: fitted.gate, legend: fitted.legend }
}

/** The cameras the camera grid shows (all of them, in order) when it shows one for this many cameras (`showsCameraGrid`); null otherwise. */
export function gridCameras<T>(cameras: readonly T[], layout: ViewLayout, swapped: boolean): readonly T[] | null {
  return showsCameraGrid(layout, swapped, cameras.length) ? cameras : null
}
