import { useMemo, useSyncExternalStore } from 'react'
import { DARK_PILL_EDGE } from './darkPillEdge'
import { liveViews, subscribeLiveViews } from '../engine/views/viewState'
import { hasTarget } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import { useDocumentStore } from '../store/documentStore'
import { useActiveShot } from '../store/resolvedNode'
import { useEditorStore, type GizmoMode } from '../store/editorStore'
import { shownGizmoMode } from '../store/shownGizmoMode'
import { objectRingItems } from './stage/stageRings'
import { Button } from './components/ui/button'
import { FLOATING } from './stage/StageSwitch'

/** The round Add button's size (CSS px). */
export const ADD_BUTTON_PX = 56
/** The gap between the bar and the Add button (CSS px). */
export const TRANSFORM_BAR_GAP_PX = 8
/** The bar's width in a row of `buttons` 64 px buttons 4 px apart, in 4 px padding and a 1 px border. */
export const transformBarWidthPx = (buttons: number) => buttons * 64 + (buttons - 1) * 4 + 2 * 4 + 2 * 1
/** Its width with Fine and Snap only (in the plan, or drawing walls); 44 px buttons tall. */
export const TRANSFORM_BAR_WIDTH_PX = transformBarWidthPx(2)
export const TRANSFORM_BAR_HEIGHT_PX = 44 + 2 * 4 + 2 * 1
/** Its width as a column (above the Add button): one 44 px button wide. */
export const TRANSFORM_BAR_COLUMN_WIDTH_PX = 44 + 2 * 4 + 2 * 1
/** The least room left between the bar and the inset (CSS px). */
const INSET_CLEARANCE_PX = 8

const editor = () => useEditorStore.getState()

/** The gizmo modes the bar offers, by their ring labels (findable-tools design, rule 1). */
const MODES: readonly { label: 'Move' | 'Rotate' | 'Scale'; mode: GizmoMode }[] = [
  { label: 'Move', mode: 'translate' },
  { label: 'Rotate', mode: 'rotate' },
  { label: 'Scale', mode: 'scale' },
]
type ModeButton = { label: string; mode: GizmoMode; disabled: boolean; reason: string | null }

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
  // An open ring hides the bar: the ring is modal (a tap outside closes it) and would otherwise lie over it (UX review m7).
  const ringOpen = useEditorStore((s) => s.ring !== null)
  const fine = useEditorStore((s) => s.fineEnabled)
  const snap = useEditorStore((s) => s.snapEnabled)
  // Rotate mode on an aimed light or camera: the gizmo shows move handles only, and this says why (aim-lock design, rules 4 and 10).
  const rotateMode = useEditorStore((s) => s.gizmoMode === 'rotate')
  const selectedId = useEditorStore((s) => s.selectedId)
  const shot = useActiveShot()
  const aimed = useDocumentStore((s) => {
    if (selectedId === null || !Object.hasOwn(s.doc.nodes, selectedId)) return false
    const n = resolveNode(s.doc, shot, selectedId)
    return hasTarget(n) && n.target !== null
  })
  const gizmoMode = useEditorStore((s) => s.gizmoMode)
  // The button pressed is the mode the gizmo shows (a light in Scale mode shows move handles: Move), not the mode last chosen.
  const shownMode = useDocumentStore((s) => (selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) ? shownGizmoMode(gizmoMode, resolveNode(s.doc, shot, selectedId)) : gizmoMode))
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  // Move, Rotate and Scale as the selection's ring offers them, with its disabled states and reasons (rule 1); none in the plan (rule 2).
  // Selected as text (a fresh list each time would never compare equal), read back below.
  const modesKey = useDocumentStore((s) => {
    if (plan || selectedId === null || !Object.hasOwn(s.doc.nodes, selectedId)) return '[]'
    const items = objectRingItems(resolveNode(s.doc, shot, selectedId), s.doc.activeCameraId === selectedId)
    const offered: ModeButton[] = MODES.flatMap((m) => {
      const i = items.find((x) => x.id === m.label)
      return i ? [{ label: m.label, mode: m.mode, disabled: i.disabled === true, reason: i.reason ?? null }] : []
    })
    return JSON.stringify(offered)
  })
  const modes = useMemo(() => JSON.parse(modesKey) as ModeButton[], [modesKey])
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  if ((!selected && !drawingWalls) || readOnly || ringOpen) return null
  // The small view of the inset, on the page (the canvas fills the window).
  const small = views?.inset ? (views.inset === 'editor' ? views.css.editor : views.css.camera) : null
  const besideRight = right + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX
  const besideLeft = windowWidth - besideRight - transformBarWidthPx(modes.length + 2)
  // Beside the button where it clears the inset and stays on screen (a narrow window, or a side drawer, leaves little room: findable-tools rule 3).
  const beside = besideLeft >= INSET_CLEARANCE_PX && (!small || besideLeft >= small.x + small.width + INSET_CLEARANCE_PX)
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
      {modes.map((m) => (
        <Button
          key={m.label}
          aria-pressed={shownMode === m.mode}
          aria-description={m.reason ?? undefined}
          title={m.reason ?? undefined}
          // A mode disabled with a reason stays tappable and says it (a touch screen shows no tooltip: old minor E3); one without is disabled.
          disabled={m.disabled && !m.reason}
          aria-disabled={m.disabled && m.reason ? true : undefined}
          variant={shownMode === m.mode ? 'active' : 'ghost'}
          className={m.disabled && m.reason ? `${size} opacity-40` : size}
          onClick={() => (m.disabled ? m.reason && editor().showNotice(m.reason) : editor().setGizmoMode(m.mode))}
        >
          {m.label}
        </Button>
      ))}
      <Button aria-pressed={fine} variant={fine ? 'active' : 'ghost'} className={size} onClick={() => editor().setFineEnabled(!fine)}>
        Fine
      </Button>
      <Button aria-pressed={snap} variant={snap ? 'active' : 'ghost'} className={size} onClick={() => editor().setSnapEnabled(!snap)}>
        Snap
      </Button>
      {/* Not in the plan: it has no gizmo (old minor F4). */}
      {rotateMode && aimed && !plan && (
        <span className={`pointer-events-none absolute bottom-full right-0 mb-2 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white ${DARK_PILL_EDGE}`}>
          Aimed: move only
        </span>
      )}
    </div>
  )
}
