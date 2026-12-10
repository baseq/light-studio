import type { Rect } from '../../core/view/viewRects'

/** A floating group's height: a 44 px control in 4 px padding and a 1 px border. */
const GROUP_PX = 44 + 2 * 4 + 2 * 1
/** The top bar's height: one row of floating groups in 8 px margins, or two rows when the window is too narrow for one. */
export const BAR_ONE_ROW_PX = 8 + GROUP_PX + 8
export const BAR_TWO_ROWS_PX = 8 + GROUP_PX + 8 + GROUP_PX + 8
/** Below this width the stage switch moves to a second row under the scene pill and the top-right controls. */
export const TWO_ROWS_BELOW_PX = 960
/** The side drawer's width: 40% of the window, held between these. */
const DRAWER_MIN_PX = 320
const DRAWER_MAX_PX = 380
/** A bottom sheet leaves at least this much of the scene above it under the bar (a ring fits: 2 x (120 + 32) px). */
const SHEET_SCENE_MIN_PX = 320
/** A bottom sheet's top, as a share of the window's height: it takes the lower half (portrait-sheet design, UX review m8). */
const SHEET_TOP_SHARE = 0.5

export type StageGeometry = {
  /** The top bar's height. */
  bar: number
  /** Whether the stage switch has a row of its own under the other top controls. */
  twoRows: boolean
  /** A drawer on the right below the bar, or a bottom sheet. */
  mode: 'side' | 'sheet'
  /** Where the drawer lies when it is open, in page coordinates. */
  drawer: Rect
}

/** Where the stage screen's fixed parts go in a window of this size. */
export function stageGeometry(width: number, height: number): StageGeometry {
  const twoRows = width < TWO_ROWS_BELOW_PX
  const bar = twoRows ? BAR_TWO_ROWS_PX : BAR_ONE_ROW_PX
  // Any portrait window, an iPad's included, has the drawer as a bottom sheet: a side column would cover 40% of a narrow scene at full
  // height (UX review m8).
  if (height > width) {
    const top = Math.min(height, Math.max(bar + SHEET_SCENE_MIN_PX, Math.round(height * SHEET_TOP_SHARE)))
    return { bar, twoRows, mode: 'sheet', drawer: { x: 0, y: top, width, height: height - top } }
  }
  const w = Math.min(DRAWER_MAX_PX, Math.max(DRAWER_MIN_PX, Math.round(width * 0.4)))
  return { bar, twoRows, mode: 'side', drawer: { x: width - w, y: bar, width: w, height: height - bar } }
}

/**
 * The visible scene area a ring must lie in: the editor view's rectangle on the page below the top bar, minus the drawer when it is open
 * (the plan's review focus: a ring never lies under the drawer or off screen).
 */
export function ringArea(editor: Rect, g: StageGeometry, drawerOpen: boolean): Rect {
  const top = Math.max(editor.y, g.bar)
  let right = editor.x + editor.width
  let bottom = editor.y + editor.height
  if (drawerOpen && g.mode === 'side') right = Math.min(right, g.drawer.x)
  if (drawerOpen && g.mode === 'sheet') bottom = Math.min(bottom, g.drawer.y)
  return { x: editor.x, y: top, width: Math.max(0, right - editor.x), height: Math.max(0, bottom - top) }
}
