import { useEffect, useReducer, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { dragScaler, formatDragReadout, type DragScaler } from '../../core/math/fineDrag'
import { tiltDegrees } from '../../core/scene/aim'
import { planToScreen } from '../../core/view/plan'
import { heightFromDrag, SIDE_VIEW_MARGIN_PX, SIDE_VIEW_MIN_HEIGHT_M, sideViewClearShift, sideViewLayout, sideViewPlace, sideViewSize, type SideViewLayout } from '../../core/view/sideView'
import type { Rect } from '../../core/view/viewRects'
import { PanOnce } from '../../engine/clearPan'
import { getObject } from '../../engine/objectRegistry'
import { consumeTouchMoves } from '../../engine/touchMoves'
import {
  abandonPlanEdit,
  commitPlanEdit,
  endTargetPreview,
  objectChanged,
  planDragging,
  planFrameCount,
  planRect,
  previewTarget,
  setHeightLive,
  subscribePlanFrames,
  worldPositionOf,
  worldTargetOf,
} from '../../engine/plan/planScene'
import { planFitPending, planOwnRefits } from '../../engine/plan/PlanCamera'
import { dragKeys, useReadoutClearedOnUnmount } from './planDrag'
import { liveViews, subscribeLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { useResolvedNode } from '../../store/resolvedNode'
import { PLAN_INK } from './planInk'

/** The side view's colours: the plan's paper and inks, following the appearance (planInk.ts). */
const INK = PLAN_INK.ink
const PAPER = PLAN_INK.paper
const FLOOR = PLAN_INK.floor
const LIGHT = PLAN_INK.light
const LIGHT_FILL = PLAN_INK.lightFill
const CAMERA = PLAN_INK.camera
const SELECTION = PLAN_INK.selection

/**
 * A drag released while moving must not fling: Chromium would then eat the click of the next tap (on Undo, say), as on the canvas and the
 * plan's overlay (see touchMoves.ts). Installed once per element (a ref callback's cleanup removes it).
 */
const consumeSideViewTouchMoves = (el: HTMLDivElement | null) => (el ? consumeTouchMoves(el) : undefined)

type Which = 'object' | 'target'
type World = { x: number; y: number; z: number }
type Drag = { pointerId: number; fromY: number; start: number; layout: SideViewLayout; target: World; scale: DragScaler }

/**
 * The side view (spec 7.5, decision H3): for the selected light, camera, board or frame with a target, in the plan, a small side-on view along the line
 * from it to its target: the floor, the object and the target at their heights (in metres), the dashed line between them and the tilt in
 * degrees. Dragging the object or the target up or down sets its height (from the floor to the top of the scene's bounds), as the plan's
 * other drags: a tenth of the travel with Fine (the toggle, or Shift held), in whole move steps from where it started with Snap (the toggle,
 * or Ctrl or Cmd held), with the live readout ("+12 cm along Y"); the object turns to stay aimed as it goes; one undo step per drag. The arrow
 * keys on either step it by the move step from where it is.
 *
 * At the bottom right of the visible scene (`visible`, given the editor rectangle; the whole editor rectangle without it), 36% of the
 * editor view wide, above the Add button; at the bottom left when the selected symbol or its target dot would be under it there
 * (`sideViewPlace`). Presses on its background reach the plan under it: only its handles and its text take them. Drawn from the objects as
 * the last plan frame drew them, so it follows drags in the plan too. Hidden while the editor view is the small view of the inset.
 */
export function SideView({ visible }: { visible?: (editor: Rect) => Rect }) {
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  const selectedId = useEditorStore((s) => s.selectedId)
  // Not in the small editor view of the inset (M3 Task 6): there is no room; it returns when the editor is large.
  const inset = useSyncExternalStore(subscribeLiveViews, () => liveViews()?.inset === 'editor')
  // The plan pans once per selection: remembered here, so leaving the plan and coming back does not pan again over the user's own pan (owner
  // decision 2026-12-16). Told of every change of selection, in 3D too, where the side view is not there to see it.
  const [once] = useState(() => new PanOnce())
  useEffect(() => {
    once.due(selectedId === null ? null : panKey(selectedId), false)
  }, [once, selectedId])
  return plan && !inset && selectedId !== null ? <SideViewOf id={selectedId} visible={visible ?? null} once={once} /> : null
}

/**
 * How far up (CSS px) the plan should pan so the side view clears the selected symbol and its target (side-view-clear design), or null
 * while the side view cannot be drawn yet.
 */
function clearShiftFor(id: string, visible: ((editor: Rect) => Rect) | null): number | null {
  const editor = planRect()
  const object = getObject(id)
  const target = worldTargetOf(id)
  if (!editor || !object || !target) return null
  const area = visible ? visible(editor) : editor
  const size = sideViewSize(editor.width, area.width - 2 * SIDE_VIEW_MARGIN_PX)
  if (size.width <= 0) return null
  const planView = useEditorStore.getState().planView
  const p = worldPositionOf(object)
  return sideViewClearShift(area, size, planToScreen(planView, editor, { x: p.x, z: p.z }), planToScreen(planView, editor, { x: target.x, z: target.z }))
}

/** What the plan pans for once: the selection, in the framing it has (a framing the plan made itself afresh lost the pan: it is due again). */
const panKey = (id: string) => `${id}:${planOwnRefits()}`

function SideViewOf({ id, visible, once }: { id: string; visible: ((editor: Rect) => Rect) | null; once: PanOnce }) {
  // Once per selection, as soon as the side view can be drawn: the plan pans up so it covers neither the symbol nor its target. Never
  // during a plan drag (that selection is skipped), nor before a pending fit is drawn, and never again for it: the user's own pans stand.
  // A view change: no undo step.
  useEffect(() => {
    const key = panKey(id)
    if (!once.due(key, true)) return
    if (planDragging() !== null) {
      once.done(key)
      return
    }
    // A fit about to be drawn would replace the pan: wait for it (the side view redraws with each plan frame).
    if (planFitPending()) return
    const shift = clearShiftFor(id, visible)
    if (shift === null) return
    once.done(key)
    if (shift <= 0) return
    const v = useEditorStore.getState().planView
    useEditorStore.getState().setPlanView({ ...v, centre: { x: v.centre.x, z: v.centre.z + shift * v.metresPerPixel } })
  })
  useSyncExternalStore(subscribePlanFrames, planFrameCount)
  useSyncExternalStore(subscribeLiveViews, liveViews)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const planView = useEditorStore((s) => s.planView)
  const node = useResolvedNode(id)
  // While a handle is dragged the drawing keeps the scale it had when the drag began, so the handle stays under the finger.
  const [frozen, setFrozen] = useState<SideViewLayout | null>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const editor = planRect()
  const object = getObject(id)
  const target = worldTargetOf(id)
  if (!node || (node.kind !== 'light' && node.kind !== 'camera' && node.kind !== 'board' && node.kind !== 'frame') || !editor || !object || !target) return null
  const area = visible ? visible(editor) : editor
  const size = sideViewSize(editor.width, area.width - 2 * SIDE_VIEW_MARGIN_PX)
  if (size.width <= 0) return null
  const p = worldPositionOf(object)
  // Not over the selected symbol or its target dot.
  const { left, top } = sideViewPlace(area, size, [planToScreen(planView, editor, { x: p.x, z: p.z }), planToScreen(planView, editor, { x: target.x, z: target.z })])
  const distance = Math.hypot(target.x - p.x, target.z - p.z)
  const layout = frozen ?? sideViewLayout(size.width, size.height, distance, p.y, target.y)
  const ox = layout.objectX
  const tx = layout.targetX
  const oy = layout.floorY - p.y * layout.scale
  const ty = layout.floorY - target.y * layout.scale
  const tilt = tiltDegrees(p, target)
  const tiltText = Math.round(Math.abs(tilt)) === 0 ? 'level' : `tilt ${Math.round(Math.abs(tilt))}° ${tilt > 0 ? 'down' : 'up'}`
  const colour = node.kind === 'camera' ? CAMERA : LIGHT
  const name = node.name
  const shared = { id, readOnly, layout, page: { x: left, y: top }, target, onDragging: setFrozen, onMoved: redraw }

  const textProps = { fontSize: 12, fontWeight: 600, fill: INK, stroke: PAPER, strokeWidth: 3, paintOrder: 'stroke' as const, strokeLinejoin: 'round' as const }
  return (
    <div
      ref={consumeSideViewTouchMoves}
      role="group"
      aria-label="Side view"
      data-width={size.width}
      data-left={left}
      data-right={left + size.width}
      data-bottom={top + size.height}
      data-scale={layout.scale}
      className="pointer-events-none absolute z-[6] overflow-hidden rounded-lg border shadow-md select-none"
      style={{ left, top, width: size.width, height: size.height, background: PAPER, borderColor: PLAN_INK.panelEdge, touchAction: 'none' }}
    >
      <svg width={size.width} height={size.height} className="block">
        <text x={10} y={18} fontSize={11} fontWeight={600} fill={FLOOR} className="pointer-events-auto">
          Side view
        </text>
        <text data-testid="side-tilt" className="pointer-events-auto" x={size.width / 2} y={18} textAnchor="middle" fontSize={13} fontWeight={700} fill={colour}>
          {tiltText}
        </text>
        <line x1={8} y1={layout.floorY} x2={size.width - 8} y2={layout.floorY} stroke={FLOOR} strokeWidth={2} />
        <line x1={ox} y1={layout.floorY} x2={ox} y2={oy} stroke={FLOOR} strokeWidth={1} strokeDasharray="2 3" />
        <line x1={tx} y1={layout.floorY} x2={tx} y2={ty} stroke={FLOOR} strokeWidth={1} strokeDasharray="2 3" />
        <line x1={ox} y1={oy} x2={tx} y2={ty} stroke={colour} strokeWidth={1.5} strokeDasharray="5 4" />
        <text x={ox - 14} y={oy + 4} textAnchor="end" className="pointer-events-auto" {...textProps}>{`${p.y.toFixed(2)} m`}</text>
        <text x={tx + 14} y={ty + 4} textAnchor="start" className="pointer-events-auto" {...textProps}>{`${target.y.toFixed(2)} m`}</text>
        <HeightHandle {...shared} which="object" at={{ x: ox, y: oy }} height={p.y} label={`Height of ${name}`}>
          {node.kind === 'light' ? (
            <circle cx={ox} cy={oy} r={8} fill={LIGHT_FILL} stroke={LIGHT} strokeWidth={2.5} />
          ) : node.kind === 'board' || node.kind === 'frame' ? (
            // A board's or frame's panel, seen from the side: a short upright bar.
            <rect x={ox - 3} y={oy - 12} width={6} height={24} rx={1} fill={PAPER} stroke={INK} strokeWidth={1.5} />
          ) : (
            <rect x={ox - 8} y={oy - 7} width={16} height={14} rx={2} fill={CAMERA} stroke={INK} strokeWidth={1} />
          )}
        </HeightHandle>
        <HeightHandle {...shared} which="target" at={{ x: tx, y: ty }} height={target.y} label={`Height of ${name}’s target`}>
          <circle cx={tx} cy={ty} r={7} fill="white" stroke={SELECTION} strokeWidth={2.5} />
        </HeightHandle>
      </svg>
    </div>
  )
}

type HandleProps = {
  id: string
  which: Which
  readOnly: boolean
  layout: SideViewLayout
  /** Where the side view's top left corner is on the page (for `data-x`, `data-y`). */
  page: { x: number; y: number }
  at: { x: number; y: number }
  height: number
  /** The target in the world, as shown when the handle was drawn. */
  target: World
  label: string
  children: ReactNode
  onDragging(layout: SideViewLayout | null): void
  onMoved(): void
}

/** The object or its target in the side view as a vertical slider (a 44 px target): see `SideView`. */
function HeightHandle({ id, which, readOnly, layout, page, at, height, target, label, children, onDragging, onMoved }: HandleProps) {
  const drag = useRef<Drag | null>(null)
  useReadoutClearedOnUnmount(drag)
  // From the floor to the top of the scene's bounds (M3 Task 5b).
  const boundsHeight = useDocumentStore((s) => s.doc.bounds.height)
  const maxHeight = () => useDocumentStore.getState().doc.bounds.height
  const heightNow = () => {
    const o = getObject(id)
    return which === 'object' ? (o ? worldPositionOf(o).y : height) : (worldTargetOf(id)?.y ?? height)
  }
  const moveTo = (start: World, h: number) => {
    const o = getObject(id)
    if (!o) return
    if (which === 'object') setHeightLive(id, o, h)
    else previewTarget(id, { ...start, y: h })
    onMoved()
  }
  const finish = (commit: boolean) => {
    if (which === 'target') return endTargetPreview(commit)
    const o = getObject(id)
    if (!o) return
    if (commit) commitPlanEdit(id, o)
    else abandonPlanEdit(id, o)
    objectChanged()
  }
  const end = (e: ReactPointerEvent, commit: boolean) => {
    const d = drag.current
    if (d?.pointerId !== e.pointerId) return
    drag.current = null
    useEditorStore.getState().setDragReadout(null)
    finish(commit)
    onDragging(null)
  }
  const onPointerDown = (e: ReactPointerEvent) => {
    if (drag.current || readOnly) return
    e.stopPropagation()
    e.preventDefault()
    drag.current = { pointerId: e.pointerId, fromY: e.clientY, start: heightNow(), layout, target: { ...target }, scale: dragScaler() }
    onDragging(layout)
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // Not capturable (a synthetic event): the moves still come to the handle.
    }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (d?.pointerId !== e.pointerId) return
    const editor = useEditorStore.getState()
    const { fine, snap } = dragKeys(e)
    // Held from the floor to the scene's height already: the readout shows the change the object or target gets (ruling R8).
    const h = heightFromDrag(d.start, d.fromY, e.clientY, d.layout.scale, { snapStep: snap ? editor.translateStep : null, scale: d.scale, fine }, maxHeight())
    moveTo(d.target, h)
    editor.setDragReadout(formatDragReadout({ kind: 'move', delta: { x: 0, y: h - d.start, z: 0 } }, fine, snap), { x: e.clientX, y: e.clientY })
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0
    if (by === 0 || readOnly || drag.current) return
    e.preventDefault()
    const step = useEditorStore.getState().translateStep
    moveTo(target, Math.min(maxHeight(), Math.max(SIDE_VIEW_MIN_HEIGHT_M, heightNow() + by * step)))
    finish(true)
  }
  return (
    <g
      role="slider"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={SIDE_VIEW_MIN_HEIGHT_M}
      aria-valuemax={boundsHeight}
      aria-valuenow={Math.round(height * 100) / 100}
      aria-valuetext={`${height.toFixed(2)} m`}
      aria-disabled={readOnly || undefined}
      tabIndex={0}
      data-x={page.x + at.x}
      data-y={page.y + at.y}
      className="pointer-events-auto cursor-ns-resize outline-none"
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => end(e, true)}
      onPointerCancel={(e) => end(e, false)}
      onLostPointerCapture={(e) => end(e, true)}
      onKeyDown={onKeyDown}
    >
      <circle cx={at.x} cy={at.y} r={22} fill="transparent" />
      {children}
    </g>
  )
}
