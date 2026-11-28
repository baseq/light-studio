import { useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { degToRad } from '../../core/math/snap'
import { boxGap, directionOfYaw, planToScreen, planWedge, scaleBarLength, screenToPlan, yawFromHandle, type PlanPoint, type PlanView } from '../../core/view/plan'
import type { Rect } from '../../core/view/viewRects'
import { getObject } from '../../engine/objectRegistry'
import {
  commitPlanEdit,
  footprintOf,
  headingOf,
  measurableFrom,
  objectChanged,
  planDragging,
  planEdgeOnSegments,
  planFrameCount,
  planRect,
  planSymbols,
  subscribePlanFrames,
  turnOnFloor,
  worldPositionOf,
  yawOf,
  type PlanSymbol,
} from '../../engine/plan/planScene'
import { consumeTouchMoves } from '../../engine/touchMoves'
import { liveViews, subscribeLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'

/** The overlay's colours, on the plan's paper (they do not follow the app's theme: the paper does not). */
const INK = '#1f2328'
const PAPER = '#f4f2ec'
const LIGHT = '#b45309'
const LIGHT_FILL = '#fcd34d'
const CAMERA = '#0369a1'
const ACTIVE_CAMERA = '#c2410c'
const SELECTION = '#2563eb'
/** An object seen edge-on (a standing plane): drawn as a line in the plan's outline colour. */
const EDGE_ON = '#262626'

/** How far the rotate handle sits outside the selected object's bounds, along its heading (CSS px). */
export const ROTATE_HANDLE_GAP_PX = 40
/** The wedge of a camera whose focus is closer than this (CSS px) is drawn this long. */
const MIN_WEDGE_PX = 40
/** The longest the scale bar is drawn (CSS px). */
const SCALE_BAR_MAX_PX = 150

type Local = { x: number; y: number }

/**
 * Over the plan (spec 7.5): the symbols and names of the lights (a disc with rays) and cameras (a body turned to its heading, its horizontal
 * field of view as a wedge out to its focus distance, and the focus distance as an arc), the selected object's outline and its rotate
 * handle, while dragging the distance to the nearest other object, and a scale bar at the bottom left of the visible scene (`visible`: the
 * part of the editor rectangle the screen's bars and drawer leave in view, given the rectangle).
 *
 * An object seen edge-on from above (a standing plane), which the plan's render cannot show, is drawn as a dark line.
 *
 * An SVG over the editor rectangle that takes no input except on the rotate handle, so presses reach the canvas (PlanControls). It is drawn
 * again after every frame that drew the plan, from the objects as that frame drew them, so it follows pans, zooms and drags exactly.
 */
export function PlanOverlay({ visible }: { visible?: (editor: Rect) => Rect }) {
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  return plan ? <PlanDrawing visible={visible ?? null} /> : null
}

/**
 * A drag on the rotate handle must not fling: Chromium would then eat the click of the next tap (on Undo, say), as on the canvas (see
 * touchMoves.ts). Installed once per svg element (a ref callback's cleanup removes it).
 */
const consumeOverlayTouchMoves = (el: SVGSVGElement | null) => (el ? consumeTouchMoves(el as unknown as HTMLElement) : undefined)

function PlanDrawing({ visible }: { visible: ((editor: Rect) => Rect) | null }) {
  useSyncExternalStore(subscribePlanFrames, planFrameCount)
  useSyncExternalStore(subscribeLiveViews, liveViews)
  const view = useEditorStore((s) => s.planView)
  const selectedId = useEditorStore((s) => s.selectedId)
  const readOnly = useDocumentStore((s) => s.readOnly)
  // Names and settings are read from the document when drawn.
  useDocumentStore((s) => s.doc)
  const rect = planRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  const local = (p: PlanPoint): Local => {
    const s = planToScreen(view, rect, p)
    return { x: s.x - rect.x, y: s.y - rect.y }
  }
  const symbols = planSymbols()
  const dragging = planDragging()
  return (
    // touch-action on the svg box itself: Chromium does not take it from the handle (an SVG shape), and would turn a finger on the handle into
    // a page pan (pointercancel).
    <svg ref={consumeOverlayTouchMoves} className="pointer-events-none absolute z-[5] select-none" style={{ left: rect.x, top: rect.y, touchAction: 'none' }} width={rect.width} height={rect.height} data-testid="plan-overlay">
      {planEdgeOnSegments().map(({ id, a, b }) => {
        const p = local(a)
        const q = local(b)
        return <line key={id} data-testid={`edge-on-${id}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={EDGE_ON} strokeWidth={3} strokeLinecap="square" />
      })}
      {selectedId !== null && <Selection id={selectedId} symbols={symbols} local={local} />}
      {symbols.map((s) => (s.kind === 'camera' ? <CameraSymbol key={s.id} s={s} view={view} local={local} /> : <LightSymbol key={s.id} s={s} local={local} />))}
      {dragging !== null && <DragDistance id={dragging} local={local} />}
      {selectedId !== null && !readOnly && dragging === null && <RotateHandle id={selectedId} symbols={symbols} view={view} rect={rect} local={local} />}
      <ScaleBar view={view} rect={rect} area={visible ? visible(rect) : null} />
    </svg>
  )
}

/** A name beside a symbol, with a paper-coloured halo so it reads over the grid and objects. */
function Label({ at, text, colour }: { at: Local; text: string; colour: string }) {
  return (
    <text x={at.x + 16} y={at.y + 4} fontSize={12} fontWeight={600} fill={colour} stroke={PAPER} strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
      {text}
    </text>
  )
}

function LightSymbol({ s, local }: { s: Extract<PlanSymbol, { kind: 'light' }>; local: (p: PlanPoint) => Local }) {
  const at = local(s.at)
  const rays = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)
  return (
    <g opacity={s.enabled ? 1 : 0.45}>
      <g data-testid={`light-${s.id}`} transform={`translate(${at.x} ${at.y})`}>
        {rays.map((a) => (
          <line key={a} x1={Math.cos(a) * 10} y1={Math.sin(a) * 10} x2={Math.cos(a) * 15} y2={Math.sin(a) * 15} stroke={LIGHT} strokeWidth={2} strokeLinecap="round" />
        ))}
        <circle r={7} fill={LIGHT_FILL} stroke={LIGHT} strokeWidth={2} />
      </g>
      <Label at={at} text={s.name} colour={INK} />
    </g>
  )
}

function CameraSymbol({ s, view, local }: { s: Extract<PlanSymbol, { kind: 'camera' }>; view: PlanView; local: (p: PlanPoint) => Local }) {
  const colour = s.active ? ACTIVE_CAMERA : CAMERA
  const at = local(s.at)
  const mpp = view.metresPerPixel
  const reach = Math.max(s.focusDistance, MIN_WEDGE_PX * mpp)
  const wedge = planWedge(s.at, s.yaw, s.fovRad, reach)
  const l = local(wedge.left)
  const r = local(wedge.right)
  const focus = planWedge(s.at, s.yaw, s.fovRad, s.focusDistance)
  const fl = local(focus.left)
  const fr = local(focus.right)
  const reachPx = reach / mpp
  const focusPx = s.focusDistance / mpp
  // The body points along the heading: its angle on the screen (y down).
  const h = directionOfYaw(s.yaw)
  const deg = (Math.atan2(h.z, h.x) * 180) / Math.PI
  return (
    <g>
      <path data-testid={`fov-wedge-${s.id}`} d={`M ${at.x} ${at.y} L ${l.x} ${l.y} A ${reachPx} ${reachPx} 0 0 1 ${r.x} ${r.y} Z`} fill={colour} fillOpacity={0.08} stroke={colour} strokeOpacity={0.7} strokeWidth={1.25} />
      <path data-testid={`focus-arc-${s.id}`} d={`M ${fl.x} ${fl.y} A ${focusPx} ${focusPx} 0 0 1 ${fr.x} ${fr.y}`} fill="none" stroke={colour} strokeWidth={2.5} strokeLinecap="round" />
      <g data-testid={`camera-${s.id}`} transform={`translate(${at.x} ${at.y}) rotate(${deg})`}>
        <rect x={-10} y={-7} width={14} height={14} rx={2} fill={colour} stroke={INK} strokeWidth={1} />
        <path d="M 4 -4 L 11 -7 L 11 7 L 4 4 Z" fill={colour} stroke={INK} strokeWidth={1} strokeLinejoin="round" />
      </g>
      <Label at={at} text={s.name} colour={INK} />
    </g>
  )
}

/** The selection: the outline of the selected object seen from above (its footprint), or a ring around a light's or camera's symbol. */
function Selection({ id, symbols, local }: { id: string; symbols: PlanSymbol[]; local: (p: PlanPoint) => Local }) {
  const symbol = symbols.find((s) => s.id === id)
  if (symbol) {
    const at = local(symbol.at)
    return <circle data-testid={`selection-${id}`} cx={at.x} cy={at.y} r={20} fill="none" stroke={SELECTION} strokeWidth={2} />
  }
  const f = footprintOf(id)
  if (!f || f.hull.length < 2) return null
  const points = f.hull.map((p) => local(p)).map((p) => `${p.x},${p.y}`).join(' ')
  return <polygon data-testid={`selection-${id}`} points={points} fill={SELECTION} fillOpacity={0.08} stroke={SELECTION} strokeWidth={f.hull.length < 3 ? 7 : 2} strokeOpacity={f.hull.length < 3 ? 0.45 : 1} strokeLinejoin="round" />
}

/** While an object is dragged: a dashed line to the nearest other object's bounds, with the distance in metres. */
function DragDistance({ id, local }: { id: string; local: (p: PlanPoint) => Local }) {
  const own = footprintOf(id)
  if (!own) return null
  let best: ReturnType<typeof boxGap> | null = null
  for (const other of measurableFrom(id)) {
    const g = boxGap(own.box, other.box)
    if (!best || g.distance < best.distance) best = g
  }
  if (!best) return null
  const a = local(best.from)
  const b = local(best.to)
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  return (
    <g>
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={SELECTION} strokeWidth={1.5} strokeDasharray="4 3" />
      <text data-testid="drag-distance" x={mid.x} y={mid.y - 8} textAnchor="middle" fontSize={13} fontWeight={700} fill={SELECTION} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
        {`${best.distance.toFixed(2)} m`}
      </text>
    </g>
  )
}

/**
 * The selected object's rotate handle: a dot `ROTATE_HANDLE_GAP_PX` outside its bounds along its heading (its local -Z seen from above).
 * Dragging it turns the object about the vertical to face the finger (`yawFromHandle`, snapped to the rotate step when snapping is on),
 * one undo step per drag; the arrow keys turn it by the rotate step. A sun has none (where it stands is what aims it).
 */
function RotateHandle({ id, symbols, view, rect, local }: { id: string; symbols: PlanSymbol[]; view: PlanView; rect: Rect; local: (p: PlanPoint) => Local }) {
  const turning = useRef<{ pointerId: number } | null>(null)
  const name = useDocumentStore((s) => (Object.hasOwn(s.doc.nodes, id) ? s.doc.nodes[id]!.name : ''))
  const object = getObject(id)
  const symbol = symbols.find((s) => s.id === id)
  const f = footprintOf(id)
  if (!object || !f || (symbol?.kind === 'light' && symbol.inSky)) return null
  const centre = f.centre
  const h = headingOf(object)
  let extent = 0
  for (const p of f.hull) extent = Math.max(extent, (p.x - centre.x) * h.x + (p.z - centre.z) * h.z)
  const edge = local({ x: centre.x + h.x * extent, z: centre.z + h.z * extent })
  const gap = extent + ROTATE_HANDLE_GAP_PX * view.metresPerPixel
  const at = local({ x: centre.x + h.x * gap, z: centre.z + h.z * gap })
  const yaw = yawOf(object)
  const editor = useEditorStore.getState()
  const step = editor.snapEnabled ? degToRad(editor.rotateStepDeg) : null

  const turnTo = (clientX: number, clientY: number) => {
    const o = getObject(id)
    if (!o) return
    const c = worldPositionOf(o)
    turnOnFloor(o, yawFromHandle({ x: c.x, z: c.z }, screenToPlan(useEditorStore.getState().planView, rect, { x: clientX, y: clientY }), step))
    objectChanged()
  }
  const end = () => {
    turning.current = null
    const o = getObject(id)
    if (o) commitPlanEdit(id, o)
    objectChanged()
  }
  const onPointerDown = (e: ReactPointerEvent) => {
    if (turning.current) return
    e.stopPropagation()
    e.preventDefault()
    turning.current = { pointerId: e.pointerId }
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // Not capturable (a synthetic event): the moves still come to the handle.
    }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    if (turning.current?.pointerId !== e.pointerId) return
    turnTo(e.clientX, e.clientY)
  }
  const onPointerEnd = (e: ReactPointerEvent) => {
    if (turning.current?.pointerId !== e.pointerId) return
    end()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? -1 : 0
    if (by === 0) return
    e.preventDefault()
    const o = getObject(id)
    if (!o) return
    const stepRad = degToRad(useEditorStore.getState().rotateStepDeg)
    turnOnFloor(o, yawFromHandle({ x: 0, z: 0 }, directionOfYaw(yawOf(o) + by * stepRad), step))
    commitPlanEdit(id, o)
    objectChanged()
  }
  const deg = Math.round((yaw * 180) / Math.PI)
  return (
    <g>
      <line x1={edge.x} y1={edge.y} x2={at.x} y2={at.y} stroke={SELECTION} strokeWidth={1.5} />
      <g
        role="slider"
        aria-label={`Turn ${name}`}
        aria-valuemin={-180}
        aria-valuemax={180}
        aria-valuenow={deg === -180 ? 180 : deg}
        aria-valuetext={`${deg === -180 ? 180 : deg}°`}
        tabIndex={0}
        data-x={at.x + rect.x}
        data-y={at.y + rect.y}
        className="pointer-events-auto cursor-grab outline-none"
        style={{ touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onKeyDown={onKeyDown}
      >
        <circle cx={at.x} cy={at.y} r={22} fill="transparent" />
        <circle cx={at.x} cy={at.y} r={8} fill="white" stroke={SELECTION} strokeWidth={2.5} />
      </g>
    </g>
  )
}

/** A scale bar at the bottom left of the visible scene: the longest round length up to `SCALE_BAR_MAX_PX`, labelled. */
function ScaleBar({ view, rect, area }: { view: PlanView; rect: Rect; area: Rect | null }) {
  const bar = scaleBarLength(view.metresPerPixel, SCALE_BAR_MAX_PX)
  const left = (area ? Math.max(area.x, rect.x) : rect.x) - rect.x + 16
  const bottom = (area ? Math.min(area.y + area.height, rect.y + rect.height) : rect.y + rect.height) - rect.y - 16
  const label = `${bar.metres} m`
  return (
    <g data-testid="scale-bar" data-px={String(Math.round(bar.px * 1000) / 1000)} data-metres={String(bar.metres)}>
      <rect x={left - 8} y={bottom - 26} width={bar.px + 16} height={34} rx={6} fill={PAPER} fillOpacity={0.85} />
      <path d={`M ${left} ${bottom - 6} L ${left} ${bottom} L ${left + bar.px} ${bottom} L ${left + bar.px} ${bottom - 6}`} fill="none" stroke={INK} strokeWidth={2} />
      <text x={left + bar.px / 2} y={bottom - 9} textAnchor="middle" fontSize={12} fontWeight={600} fill={INK}>
        {label}
      </text>
    </g>
  )
}
