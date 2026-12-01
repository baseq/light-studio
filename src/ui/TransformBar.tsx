import { useSyncExternalStore } from 'react'
import { liveViews, subscribeLiveViews } from '../engine/views/viewState'
import { hasTarget } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'
import { FLOATING } from './stage/StageSwitch'

/** The round Add button's size (CSS px). */
export const ADD_BUTTON_PX = 56
/** The gap between the bar and the Add button (CSS px). */
export const TRANSFORM_BAR_GAP_PX = 8
/** The bar's size in a row: two 64 px buttons 4 px apart, in 4 px padding and a 1 px border; 44 px buttons tall. */
export const TRANSFORM_BAR_WIDTH_PX = 2 * 64 + 4 + 2 * 4 + 2 * 1
export const TRANSFORM_BAR_HEIGHT_PX = 44 + 2 * 4 + 2 * 1
/** Its width as a column (above the Add button): one 44 px button wide. */
export const TRANSFORM_BAR_COLUMN_WIDTH_PX = 44 + 2 * 4 + 2 * 1
/** The least room left between the bar and the inset (CSS px). */
const INSET_CLEARANCE_PX = 8

const editor = () => useEditorStore.getState()

/**
 * The Transform bar: the Fine and Snap toggles, floating beside the Add button (to its left, on its level), shown while an object is selected
 * or the wall tool is drawing (where Fine frees a wall's angle: a tablet has no Shift, ruling R12), and the scene can be edited, in every
 * stage, in the plan and in 3D. Where beside the button would reach the inset (bottom left), it goes
 * above the button instead, as a column in the button's own width. `right` and `bottom` are the Add button's (it already stands clear of
 * an open drawer). Its Snap is the same setting as the Snap settings' toggle. Editor state: not saved, not undoable.
 */
export function TransformBar({ right, bottom, windowWidth }: { right: number; bottom: number; windowWidth: number }) {
  const selected = useEditorStore((s) => s.selectedId !== null)
  // The wall tool is active (WallTool: wall mode, in the plan); it selects nothing.
  const drawingWalls = useEditorStore((s) => s.wallMode && s.editorProjection === 'plan')
  const readOnly = useDocumentStore((s) => s.readOnly)
  const fine = useEditorStore((s) => s.fineEnabled)
  const snap = useEditorStore((s) => s.snapEnabled)
  // Rotate mode on an aimed light or camera: the gizmo shows move handles only, and this says why (aim-lock design, rules 4 and 10).
  const rotateMode = useEditorStore((s) => s.gizmoMode === 'rotate')
  const selectedId = useEditorStore((s) => s.selectedId)
  const aimed = useDocumentStore((s) => {
    if (selectedId === null || !Object.hasOwn(s.doc.nodes, selectedId)) return false
    const n = resolveNode(s.doc, activeShot(), selectedId)
    return hasTarget(n) && n.target !== null
  })
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  if ((!selected && !drawingWalls) || readOnly) return null
  // The small view of the inset, on the page (the canvas fills the window).
  const small = views?.inset ? (views.inset === 'editor' ? views.css.editor : views.css.camera) : null
  const besideRight = right + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX
  const besideLeft = windowWidth - besideRight - TRANSFORM_BAR_WIDTH_PX
  const beside = !small || besideLeft >= small.x + small.width + INSET_CLEARANCE_PX
  const place = beside
    ? { right: besideRight, bottom: bottom + (ADD_BUTTON_PX - TRANSFORM_BAR_HEIGHT_PX) / 2 }
    : { right: right + (ADD_BUTTON_PX - TRANSFORM_BAR_COLUMN_WIDTH_PX) / 2, bottom: bottom + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX }
  const size = beside ? 'w-16 rounded-full' : 'w-11 rounded-full px-0 text-xs'
  return (
    <div
      role="group"
      aria-label="Transform"
      data-place={beside ? 'beside' : 'above'}
      className={`${FLOATING} fixed z-20 transition-[right,bottom] duration-200 ${beside ? '' : 'flex-col'}`}
      style={place}
    >
      <Button aria-pressed={fine} variant={fine ? 'active' : 'ghost'} className={size} onClick={() => editor().setFineEnabled(!fine)}>
        Fine
      </Button>
      <Button aria-pressed={snap} variant={snap ? 'active' : 'ghost'} className={size} onClick={() => editor().setSnapEnabled(!snap)}>
        Snap
      </Button>
      {rotateMode && aimed && (
        <span className="pointer-events-none absolute bottom-full right-0 mb-2 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white">
          Aimed: move only
        </span>
      )}
    </div>
  )
}
