import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { angleTracker, dragScaler, formatDragReadout, type AngleTracker, type DragScaler } from '../../core/math/fineDrag'
import { degToRad } from '../../core/math/snap'
import { distanceToTarget } from '../../core/scene/aim'
import { clampFloorToBounds } from '../../core/scene/bounds'
import { jointsAt, snapWallPoint, wallEnds } from '../../core/scene/walls'
import type { FloorPoint, Vec3, WallNode } from '../../core/schema/types'
import { subjectHeightAt } from '../aimLock'
import { boxGap, diffusionFan, directionOfYaw, FAN_SPREAD_DEG, movedOnPlan, planBoundsRect, planToScreen, planWedge, scaleBarLength, screenToPlan, turnedOnPlan, yawFromHandle, type PlanPoint, type PlanView } from '../../core/view/plan'
import { labelBox, nameSpots, placeLabels, type LabelRequest, type LabelSpot, type SymbolBox } from '../../core/view/planLabels'
import type { Rect } from '../../core/view/viewRects'
import { getObject } from '../../engine/objectRegistry'
import { dragKeys, useReadoutClearedOnUnmount } from './planDrag'
import {
  commitPlanEdit,
  endTargetPreview,
  endWallCorner,
  footprintOf,
  headingOf,
  measurableFrom,
  objectChanged,
  planDragging,
  planEdgeOnSegments,
  planFrameCount,
  planCameraInset,
  planObjects,
  planRect,
  planSymbols,
  planTargetDragging,
  previewTarget,
  previewWallCorner,
  subscribePlanFrames,
  turnOnFloor,
  wallCornerDragging,
  worldPositionOf,
  yawOf,
  type PlanSymbol,
} from '../../engine/plan/planScene'
import { consumeTouchMoves } from '../../engine/touchMoves'
import { requestPlanFit } from '../../engine/plan/PlanCamera'
import { liveViews, subscribeLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { useAppearanceStore } from '../../store/appearanceStore'
import { PLAN_INK } from './planInk'

/** The overlay's colours, on the plan's paper: theme variables that follow the appearance with the paper (planInk.ts). */
const INK = PLAN_INK.ink
const PAPER = PLAN_INK.paper
const LIGHT = PLAN_INK.light
const LIGHT_FILL = PLAN_INK.lightFill
const CAMERA = PLAN_INK.camera
const ACTIVE_CAMERA = PLAN_INK.activeCamera
const SELECTION = PLAN_INK.selection
/** The bounds' outline (planInk.ts). */
const BOUNDS_LINE = PLAN_INK.bounds
/** How much darker the paper outside the bounds is drawn (black at this opacity). */
const OUTSIDE_TINT = PLAN_INK.outsideOpacity
/** An object seen edge-on (a standing plane): drawn as a line in the plan's outline colour. */
const EDGE_ON = PLAN_INK.edgeOn

/** How far the rotate handle sits outside the selected object's bounds, along its heading (CSS px). */
export const ROTATE_HANDLE_GAP_PX = 40
/** The wedge of a camera whose focus is closer than this (CSS px) is drawn this long. */
const MIN_WEDGE_PX = 40
/** How long (CSS px) a spot's beam and a soft box's half disc are drawn, and how wide a bulb's all-round circle. */
const BEAM_PX = 80
const AREA_PX = 44
const BULB_PX = 26
/**
 * A light that shines this steeply down (its aim's part along the floor below this, about 70 degrees or more below level) shows the pool
 * it lights on the floor instead of a beam along the floor.
 */
const STEEP_FLOOR_PART = 0.35
/** How far (CSS px) a camera's field-of-view angle is written from it, along its heading. */
const FOV_LABEL_PX = 46
/** The longest the scale bar is drawn (CSS px). */
const SCALE_BAR_MAX_PX = 150
/** How long a free light's or camera's direction tick is (CSS px), and how far from its centre it starts (outside the symbol). */
export const DIRECTION_TICK_PX = 24
const TICK_FROM_PX = 17

type Local = { x: number; y: number }

/**
 * Over the plan (spec 7.5): the symbols and names of the lights (a disc with rays, and where each shines with its spread) and cameras (a body turned to its heading, its horizontal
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
  // The views as drawn (the inset's hole and the small editor's labels follow them, not only plan frames).
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const view = useEditorStore((s) => s.planView)
  const selectedId = useEditorStore((s) => s.selectedId)
  const addPoint = useEditorStore((s) => s.addPoint)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const wallMode = useEditorStore((s) => s.wallMode)
  // Names and settings are read from the document when drawn.
  const doc = useDocumentStore((s) => s.doc)
  const selectedWall = selectedId !== null && Object.hasOwn(doc.nodes, selectedId) && doc.nodes[selectedId]?.kind === 'wall' ? (doc.nodes[selectedId] as WallNode) : null
  const rect = planRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  const local = (p: PlanPoint): Local => {
    const s = planToScreen(view, rect, p)
    return { x: s.x - rect.x, y: s.y - rect.y }
  }
  const symbols = planSymbols()
  const selectedAimed = symbols.some((s) => s.id === selectedId && 'target' in s && s.target !== null)
  const dragging = planDragging()
  // The plan in view (the screen's bars and an open drawer cover the rest): labels stay inside it.
  const area = visible ? visible(rect) : rect
  const targetDragging = planTargetDragging()
  // The inset (M3 Task 6): in the small editor view the distance labels are left out (no room); where the camera view is the inset over the
  // plan, nothing of the plan is drawn over it, nor takes its presses (a hole in the overlay).
  const small = views?.inset === 'editor'
  const over = planCameraInset()
  const hole = over
    ? (() => {
        const x0 = over.x - rect.x
        const y0 = over.y - rect.y
        const x1 = x0 + over.width
        const y1 = y0 + over.height
        return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x0}px ${y0}px, ${x1}px ${y0}px, ${x1}px ${y1}px, ${x0}px ${y1}px, ${x0}px ${y0}px)`
      })()
    : undefined
  const scale = scaleBarPlace(view, rect, visible ? visible(rect) : null)
  return (
    <>
    {/* touch-action on the svg box itself: Chromium does not take it from the handle (an SVG shape), and would turn a finger on the handle
        into a page pan (pointercancel). */}
    <svg ref={consumeOverlayTouchMoves} className="pointer-events-none absolute z-[5] select-none" style={{ left: rect.x, top: rect.y, touchAction: 'none', clipPath: hole }} width={rect.width} height={rect.height} data-testid="plan-overlay">
      <Bounds view={view} rect={rect} />
      {planEdgeOnSegments().map(({ id, a, b }) => {
        const p = local(a)
        const q = local(b)
        return <line key={id} data-testid={`edge-on-${id}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={EDGE_ON} strokeWidth={3} strokeLinecap="square" />
      })}
      {addPoint !== null && <AddPoint at={local({ x: addPoint.x, z: addPoint.z })} />}
      {selectedId !== null && <Selection id={selectedId} symbols={symbols} local={local} />}
      {symbols.map((s) => (
        <Aim key={`aim-${s.id}`} s={s} local={local} />
      ))}
      {symbols.map((s) =>
        s.kind === 'camera' ? (
          <CameraSymbol key={s.id} s={s} view={view} local={local} />
        ) : s.kind === 'board' ? (
          <BoardSymbol key={s.id} s={s} local={local} />
        ) : s.kind === 'frame' ? (
          <FrameSymbol key={s.id} s={s} local={local} />
        ) : (
          <LightSymbol key={s.id} s={s} view={view} local={local} />
        ),
      )}
      <PlanLabels
        symbols={symbols}
        view={view}
        local={local}
        inView={{ x: area.x - rect.x, y: area.y - rect.y, width: area.width, height: area.height }}
        hole={over ? { x: over.x - rect.x, y: over.y - rect.y, width: over.width, height: over.height } : null}
        keep={[selectedId, dragging, targetDragging]}
        dragging={dragging !== null || targetDragging !== null}
      />
      {dragging !== null && !small && <DragDistance id={dragging} local={local} />}
      {!small && symbols.map((s) => ((s.id === dragging || s.id === targetDragging) && s.target ? <TargetDistance key={`distance-${s.id}`} s={s} local={local} /> : null))}
      {/* A wall is turned by its corners, not a rotate handle. */}
      {/* An aimed light or camera is turned by its target, not a rotate handle (aim-lock design, rule 4). */}
      {selectedId !== null && !selectedWall && !selectedAimed && !readOnly && dragging === null && targetDragging === null && <RotateHandle id={selectedId} symbols={symbols} view={view} rect={rect} local={local} />}
      {selectedWall && !readOnly && !wallMode && dragging === null && <WallCorners wall={selectedWall} view={view} rect={rect} local={local} />}
      {symbols.map((s) => (s.target && s.id === selectedId && !readOnly && dragging === null ? <TargetHandle key={`target-${s.id}`} s={s} view={view} rect={rect} local={local} /> : null))}
      <ScaleBar place={scale} />
    </svg>
    {!wallMode && <ObjectNames rect={rect} area={area} hole={over} local={local} selectedId={selectedId} />}
    {/* Frames the set's boundary again (plan-fit design, rule 3): the plan's view only, no undo step. */}
    <button
      type="button"
      onClick={requestPlanFit}
      // What it frames, said with its name (old minor E5): the small Camera-stage plan frames the objects (camera-placement design, rule 7).
      aria-description={small ? 'Frames the objects' : 'Frames the whole set'}
      title={small ? 'Frames the objects' : 'Frames the whole set'}
      className="absolute z-[6] flex h-11 min-w-11 items-center justify-center rounded-md border border-border bg-card/90 px-3 text-xs font-semibold shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      style={{ left: rect.x + scale.left + scale.bar.px + 16, top: rect.y + scale.bottom - 34 }}
    >
      Fit
    </button>
    </>
  )
}

/** Half the side of an object's named button: a 44 px target. */
const NAME_TARGET_HALF_PX = 22

/**
 * Over each object the plan shows, an invisible button named after it, which selects it as a tap does (UX review p4): so VoiceOver can find
 * the plan's objects by touch, and the keyboard can reach them. It takes no presses of its own (they reach the plan as before); keyboard focus
 * shows it. None where it could not be seen or tapped: outside the plan in view (`area`) or inside the camera inset's hole; except the
 * selected object's and the focused one's, so that selecting (which opens the drawer over the object) or a pan never takes the focus away.
 */
function ObjectNames({ rect, area, hole, local, selectedId }: { rect: Rect; area: Rect; hole: Rect | null; local: (p: PlanPoint) => Local; selectedId: string | null }) {
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
  return (
    <>
      {planObjects().map((o) => {
        const p = local(o.at)
        const x = p.x + rect.x
        const y = p.y + rect.y
        const kept = o.id === selectedId || o.id === focusedId
        if (!kept && (!inside(area, x, y) || (hole && inside(hole, x, y)))) return null
        return (
          <button
            key={o.id}
            type="button"
            aria-label={o.label}
            aria-pressed={o.id === selectedId}
            onClick={() => useEditorStore.getState().select(o.id)}
            onFocus={() => setFocusedId(o.id)}
            onBlur={() => setFocusedId((f) => (f === o.id ? null : f))}
            // Transparent (no opacity 0: one less reason for a screen reader to pass it by); keyboard focus shows its outline.
            className="pointer-events-none absolute z-[6] rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ left: x - NAME_TARGET_HALF_PX, top: y - NAME_TARGET_HALF_PX, width: 2 * NAME_TARGET_HALF_PX, height: 2 * NAME_TARGET_HALF_PX }}
          />
        )
      })}
    </>
  )
}

/** How far round a light's or camera's centre its symbol reaches, and a board's or frame's middle (CSS px): other labels keep clear of it. */
const SYMBOL_HALF_PX = 15
const PANEL_HALF_PX = 6
/** How far an angle moves down or up from its usual place when that is taken (CSS px). */
const ANGLE_SHIFT_PX = 16

/** The spots whose label lies wholly inside `area` (the plan in view); all of them when none does (an object under the drawer). */
function spotsInView(spots: LabelSpot[], text: string, area: Rect): LabelSpot[] {
  const inside = spots.filter((p) => {
    const b = labelBox(p, text)
    return b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height
  })
  return inside.length > 0 ? inside : spots
}

/** A label's look: what it says, its colour and weight, whether it is dimmed (a light turned off), and (an angle's) its test id. */
type LabelLook = { text: string; colour: string; weight: number; dim: boolean; testId?: string }

/** Names before angles; the selection's (kept) before both. */
const labelRank = (r: LabelRequest) => (r.keep ? 0 : 2) + (r.key.startsWith('name-') ? 0 : 1)

/**
 * The plan's names and angles, placed so none prints over another or over another object's symbol (plan-labels design): the selection's
 * (and a dragged object's: `keep`) first and always drawn, then the other names, then the other angles; a label with no free place is left
 * out, as is one outside the plan in view (`inView`) or in the camera inset's `hole`. Drawn over every symbol, with a paper-coloured halo so they read over the grid and objects. An angle says what it is ("30° beam",
 * "40° view").
 */
function PlanLabels({ symbols, view, local, inView, hole, keep, dragging }: { symbols: PlanSymbol[]; view: PlanView; local: (p: PlanPoint) => Local; inView: Rect; hole: Rect | null; keep: (string | null)[]; dragging: boolean }) {
  // Each label's slot when last drawn: during a drag it goes back there while that is free, so labels do not hop as the object moves (old minor F1).
  const [lastSlots] = useState(() => new Map<string, string>())
  const looks = new Map<string, LabelLook>()
  const requests: LabelRequest[] = []
  // The camera inset's hole shows none of the plan: a label there would not be seen (an owner no object has).
  const boxes: SymbolBox[] = hole ? [{ owner: '', box: hole }] : []
  for (const s of symbols) {
    const at = local(s.at)
    const half = s.kind === 'board' || s.kind === 'frame' ? PANEL_HALF_PX : SYMBOL_HALF_PX
    boxes.push({ owner: s.id, box: { x: at.x - half, y: at.y - half, width: 2 * half, height: 2 * half } })
    const kept = keep.includes(s.id)
    const dim = s.kind === 'light' && !s.enabled
    // Its heading on the screen (the plan draws a floor point's z down the screen); none for a light aimed steeply down (a pool, no beam).
    const heading = s.kind === 'light' && !beamAlongFloor(s) ? undefined : directionOfYaw(s.yaw)
    const facing = heading && { x: heading.x, y: heading.z }
    looks.set(`name-${s.id}`, { text: s.name, colour: INK, weight: 600, dim })
    requests.push({ key: `name-${s.id}`, owner: s.id, text: s.name, spots: spotsInView(nameSpots(at, facing), s.name, inView), keep: kept })
    const angle = s.kind === 'light' ? beamAngle(s, view, local) : s.kind === 'camera' ? fovAngle(s, local) : null
    if (!angle) continue
    const text = `${Math.round(angle.deg)}° ${angle.word}`
    const key = `${s.kind === 'camera' ? 'fov' : 'beam'}-angle-${s.id}`
    looks.set(key, { text, colour: angle.colour, weight: 700, dim, testId: key })
    // Where it is usually written, else a line below or above it (a pool's angle would otherwise meet its own light's name).
    const spots = (
      [
        ['usual', 0],
        ['lower', ANGLE_SHIFT_PX],
        ['upper', -ANGLE_SHIFT_PX],
      ] as const
    ).map(([slot, dy]): LabelSpot => ({ x: angle.at.x, y: angle.at.y + 4 + dy, anchor: 'middle', slot }))
    requests.push({ key, owner: s.id, text, spots: spotsInView(spots, text, inView), keep: kept })
  }
  // A stable sort: within each rank, the drawing order.
  const order = requests.sort((a, b) => labelRank(a) - labelRank(b))
  // Only while an object is dragged: after it, labels go back to their preferred places (round F review).
  const placed = placeLabels(order, boxes, dragging ? lastSlots : undefined)
  useEffect(() => {
    lastSlots.clear()
    for (const [key, at] of placed) if (at?.slot) lastSlots.set(key, at.slot)
  })
  return (
    <g>
      {order.map((r) => {
        const at = placed.get(r.key)
        const look = looks.get(r.key)!
        if (!at) return null
        return (
          <text key={r.key} data-label="" data-testid={look.testId} x={at.x} y={at.y} textAnchor={at.anchor} opacity={look.dim ? 0.45 : undefined} fontSize={12} fontWeight={look.weight} fill={look.colour} stroke={PAPER} strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
            {look.text}
          </text>
        )
      })}
    </g>
  )
}

/** Whether a light's beam is drawn along the floor from it (a spot or soft box not aimed steeply down). */
function beamAlongFloor(s: Extract<PlanSymbol, { kind: 'light' }>): boolean {
  if (s.inSky || s.lightType === 'point') return false
  return !(s.aim.y < 0 && Math.hypot(s.aim.x, s.aim.z) < STEEP_FLOOR_PART)
}

type LightSymbolOf = Extract<PlanSymbol, { kind: 'light' }>

/**
 * A light aimed steeply down: the pool it lights, along its axis to the floor (or to the frame that diffuses it: review M7), on the screen,
 * with the cone's radius there; a soft box lights a broad area.
 */
function floorPool(s: LightSymbolOf, view: PlanView, local: (p: PlanPoint) => Local) {
  const cutAt = s.diffuser && s.diffuser.height < s.height ? s.diffuser : null
  const t = (s.height - (cutAt?.height ?? 0)) / -s.aim.y
  const centre = local({ x: s.at.x + s.aim.x * t, z: s.at.z + s.aim.z * t })
  const r = s.beam?.shape === 'wedge' ? (t * Math.tan(((s.beam.deg / 2) * Math.PI) / 180)) / view.metresPerPixel : AREA_PX
  return { centre, r, cutAt }
}

/** A beam along the floor: its heading, how long it is drawn (CSS px; diffused, up to the frame: M3 Task 5c-2), and whether a frame cuts it short. */
function floorBeam(s: LightSymbolOf, view: PlanView) {
  const h = directionOfYaw(s.yaw)
  const cut = s.diffuser
  const toFrame = cut ? Math.max(0, (cut.centre.x - s.at.x) * h.x + (cut.centre.z - s.at.z) * h.z) / view.metresPerPixel : null
  const cutShort = toFrame !== null && toFrame > 0
  const lengthPx = cutShort ? toFrame : s.beam?.shape === 'wedge' ? BEAM_PX : AREA_PX
  return { h, cut, lengthPx, cutShort }
}

/** A light's spread (a spot's cone, a soft box's 180°) and where it is written: beside its floor pool, or past the end of its beam. */
function beamAngle(s: LightSymbolOf, view: PlanView, local: (p: PlanPoint) => Local): { at: Local; deg: number; colour: string; word: string } | null {
  if (s.inSky || !s.beam) return null
  const deg = s.beam.shape === 'wedge' ? s.beam.deg : 180
  const word = s.box?.gridDeg != null ? 'grid' : 'beam'
  if (!beamAlongFloor(s)) {
    const { centre, r } = floorPool(s, view, local)
    return { at: { x: centre.x + r + 16, y: centre.y + 14 }, deg, colour: LIGHT, word }
  }
  const at = local(s.at)
  const { h, lengthPx, cutShort } = floorBeam(s, view)
  // Cut at a frame, the angle goes inside the beam (the frame's name is beyond it).
  const labelPx = cutShort ? Math.max(24, lengthPx - 28) : lengthPx + 18
  return { at: { x: at.x + h.x * labelPx, y: at.y + h.z * labelPx }, deg, colour: LIGHT, word }
}

/** A camera's horizontal field of view and where it is written: along its heading. */
function fovAngle(s: Extract<PlanSymbol, { kind: 'camera' }>, local: (p: PlanPoint) => Local): { at: Local; deg: number; colour: string; word: string } {
  const at = local(s.at)
  const h = directionOfYaw(s.yaw)
  return { at: { x: at.x + h.x * FOV_LABEL_PX, y: at.y + h.z * FOV_LABEL_PX }, deg: (s.fovRad * 180) / Math.PI, colour: s.active ? ACTIVE_CAMERA : CAMERA, word: 'view' }
}

/**
 * Where a light shines (owner checkpoint 2), with its spread written beside it: a spot's beam as a wedge of its cone angle along its
 * heading, or, aimed steeply down, the pool it lights on the floor (where its axis meets the floor, radius distance x tan(cone / 2)); a soft
 * box's light as a half disc on the side it faces (180°), or a circle when it faces the floor; a bulb's as a circle all round (no angle).
 * The sun and moon shine from the sky everywhere: no beam. A gelled light's beam is filled with its gelled colour (as its helper shows it).
 */
/** A beam's fill: stronger on the dark paper, where a deep gel at the light paper's strength nearly vanishes (deferred-minors A2). */
const BEAM_OPACITY = 0.22
const BEAM_OPACITY_DARK = 0.4

function LightBeam({ s, view, local }: { s: LightSymbolOf; view: PlanView; local: (p: PlanPoint) => Local }) {
  const dark = useAppearanceStore((st) => st.dark)
  if (s.inSky) return null
  const mpp = view.metresPerPixel
  const at = local(s.at)
  const props = { fill: s.gelColour ?? LIGHT_FILL, fillOpacity: dark ? BEAM_OPACITY_DARK : BEAM_OPACITY, stroke: LIGHT, strokeOpacity: 0.75, strokeWidth: 1.25 }
  if (s.lightType === 'point') return <circle data-testid={`beam-${s.id}`} cx={at.x} cy={at.y} r={BULB_PX} {...props} strokeDasharray="3 3" />
  if (!beamAlongFloor(s)) {
    const { centre, r, cutAt } = floorPool(s, view, local)
    return <circle data-testid={`beam-${s.id}`} data-cut={cutAt?.frameId} cx={centre.x} cy={centre.y} r={r} {...props} strokeDasharray="5 3" />
  }
  const { h, cut, lengthPx } = floorBeam(s, view)
  const length = lengthPx * mpp
  if (s.beam?.shape === 'wedge') {
    const w = planWedge(s.at, s.yaw, (s.beam.deg * Math.PI) / 180, length)
    const l = local(w.left)
    const r = local(w.right)
    return (
      <g>
        <path data-testid={`beam-${s.id}`} data-cut={cut?.frameId} d={`M ${at.x} ${at.y} L ${l.x} ${l.y} A ${lengthPx} ${lengthPx} 0 0 1 ${r.x} ${r.y} Z`} {...props} />
      </g>
    )
  }
  // A panel or a box without a grid: the half disc in front of it, from its left through its front to its right.
  const w = planWedge(s.at, s.yaw, Math.PI, length)
  const l = local(w.left)
  const r = local(w.right)
  const f = { x: at.x + h.x * lengthPx, y: at.y + h.z * lengthPx }
  return (
    <g>
      <path data-testid={`beam-${s.id}`} data-cut={cut?.frameId} d={`M ${at.x} ${at.y} L ${l.x} ${l.y} A ${lengthPx} ${lengthPx} 0 0 1 ${f.x} ${f.y} A ${lengthPx} ${lengthPx} 0 0 1 ${r.x} ${r.y} Z`} {...props} />
    </g>
  )
}

/** How far in front of the lamp's dot its box's face is drawn (CSS px): clear of the dot's rays. */
const BOX_FACE_GAP_PX = 20

/**
 * A soft box fitted to a lamp: its face as a thick line across the aim in front of the lamp, as long as the face reaches across the aim (to
 * scale). Aimed steeply down, the face lies nearly flat: its outline seen from above (its corners projected on the floor), centred on the lamp.
 */
function BoxFace({ s, view, local }: { s: LightSymbolOf; view: PlanView; local: (p: PlanPoint) => Local }) {
  if (!s.box) return null
  if (!beamAlongFloor(s)) {
    const points = s.box.footprint.map((o) => local({ x: s.at.x + o.x, z: s.at.z + o.z }))
    return <polygon data-testid={`box-${s.id}`} points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={LIGHT} strokeWidth={3} strokeLinejoin="miter" />
  }
  const at = local(s.at)
  const h = directionOfYaw(s.yaw)
  const half = s.box.faceM / view.metresPerPixel / 2
  const cx = at.x + h.x * BOX_FACE_GAP_PX
  const cy = at.y + h.z * BOX_FACE_GAP_PX
  // Across the aim on the screen: the heading turned a quarter.
  return <line data-testid={`box-${s.id}`} x1={cx - h.z * half} y1={cy + h.x * half} x2={cx + h.z * half} y2={cy - h.x * half} stroke={LIGHT} strokeWidth={4} strokeLinecap="butt" />
}

function LightSymbol({ s, view, local }: { s: LightSymbolOf; view: PlanView; local: (p: PlanPoint) => Local }) {
  const at = local(s.at)
  const rays = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)
  return (
    <g opacity={s.enabled ? 1 : 0.45}>
      <LightBeam s={s} view={view} local={local} />
      <DiffusionFan s={s} view={view} local={local} />
      <BoxFace s={s} view={view} local={local} />
      <g data-testid={`light-${s.id}`} transform={`translate(${at.x} ${at.y})`}>
        {rays.map((a) => (
          <line key={a} x1={Math.cos(a) * 10} y1={Math.sin(a) * 10} x2={Math.cos(a) * 15} y2={Math.sin(a) * 15} stroke={LIGHT} strokeWidth={2} strokeLinecap="round" />
        ))}
        <circle r={7} fill={LIGHT_FILL} stroke={LIGHT} strokeWidth={2} />
      </g>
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
    </g>
  )
}

/** How thick a bounce board's panel is drawn (CSS px), and its dark outline (white and silver only, which would not show on the paper). */
const BOARD_PX = 6
const BOARD_OUTLINE_PX = 9

/**
 * A bounce board (M3 Task 5c) seen from above: its panel edge-on, a thick line of its width turned to its heading, in its surface's colour
 * over an outline in the ink when it would not show on the paper (white and silver on the light paper, the black flag on the dark: p5 review
 * I1), with its name.
 */
function BoardSymbol({ s, local }: { s: Extract<PlanSymbol, { kind: 'board' }>; local: (p: PlanPoint) => Local }) {
  const a = local(s.a)
  const b = local(s.b)
  const dark = useAppearanceStore((st) => st.dark)
  const outlined = dark ? s.surface === 'black' : s.surface === 'white' || s.surface === 'silver'
  const line = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, strokeLinecap: 'butt' as const }
  return (
    <g>
      <PanelOutline id={s.id} outline={s.outline} local={local} dashed={false} />
      {outlined && <line data-testid={`board-outline-${s.id}`} {...line} stroke={INK} strokeWidth={BOARD_OUTLINE_PX} />}
      <line data-testid={`board-${s.id}`} {...line} stroke={s.colour} strokeWidth={BOARD_PX} />
    </g>
  )
}

/** A tilted board's or frame's footprint seen from above: its outline only, so what is under it shows (review I1). */
function PanelOutline({ id, outline, local, dashed }: { id: string; outline: PlanPoint[] | null; local: (p: PlanPoint) => Local; dashed: boolean }) {
  if (!outline) return null
  const points = outline.map((p) => local(p)).map((p) => `${p.x},${p.y}`).join(' ')
  return <polygon data-testid={`panel-outline-${id}`} points={points} fill="none" stroke={INK} strokeOpacity={0.6} strokeWidth={1.25} strokeDasharray={dashed ? '5 4' : undefined} />
}

/**
 * A diffusion frame (M3 Task 5c-2) seen from above: its cloth edge-on, a white line of its width turned to its heading over a dashed dark
 * outline, with its name; on the dark paper, where that outline is light, dashes of the paper over the cloth (deferred-minors A2).
 */
function FrameSymbol({ s, local }: { s: Extract<PlanSymbol, { kind: 'frame' }>; local: (p: PlanPoint) => Local }) {
  const dark = useAppearanceStore((st) => st.dark)
  const a = local(s.a)
  const b = local(s.b)
  const line = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, strokeLinecap: 'butt' as const }
  return (
    <g>
      <PanelOutline id={s.id} outline={s.outline} local={local} dashed />
      <line data-testid={`frame-outline-${s.id}`} {...line} stroke={INK} strokeWidth={BOARD_OUTLINE_PX} strokeDasharray="4 3" />
      <line data-testid={`frame-${s.id}`} {...line} stroke="#ffffff" strokeWidth={BOARD_PX - 2} />
      {dark && <line data-testid={`frame-dash-${s.id}`} {...line} stroke={PAPER} strokeWidth={BOARD_PX - 3} strokeDasharray="4 3" />}
    </g>
  )
}

/** How far the fan beyond a diffusion frame is drawn: at least this many CSS px, and at least the frame's width; its fill is lighter than a beam's. */
const FAN_PX = 90
const FAN_OPACITY = 0.1
const FAN_OPACITY_DARK = 0.2

/**
 * Beyond a diffusion frame (M3 Task 5c-2) a diffused light spreads wider and softer: a lighter fan from the frame's edges, 60 degrees each
 * side of its normal (`diffusionFan`).
 */
function DiffusionFan({ s, view, local }: { s: Extract<PlanSymbol, { kind: 'light' }>; view: PlanView; local: (p: PlanPoint) => Local }) {
  const dark = useAppearanceStore((st) => st.dark)
  const d = s.diffuser
  if (!d) return null
  const fanOpacity = dark ? FAN_OPACITY_DARK : FAN_OPACITY
  const reach = Math.max(FAN_PX * view.metresPerPixel, Math.hypot(d.b.x - d.a.x, d.b.z - d.a.z))
  if (Math.hypot(d.out.x, d.out.z) < 0.5) {
    // A frame lying flat spreads its light all round below it: a circle out to 60 degrees from straight down, at the floor.
    const c = local(d.centre)
    const r = (Math.hypot(d.b.x - d.a.x, d.b.z - d.a.z) / 2 + d.height * Math.tan((FAN_SPREAD_DEG * Math.PI) / 180)) / view.metresPerPixel
    return <circle data-testid={`fan-${s.id}`} cx={c.x} cy={c.y} r={r} fill={s.gelColour ?? LIGHT_FILL} fillOpacity={fanOpacity} stroke={LIGHT} strokeOpacity={0.4} strokeWidth={1} strokeDasharray="2 3" />
  }
  const points = diffusionFan(d.a, d.b, d.out, reach).map((p) => local(p))
  return <polygon data-testid={`fan-${s.id}`} points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill={s.gelColour ?? LIGHT_FILL} fillOpacity={fanOpacity} stroke={LIGHT} strokeOpacity={0.4} strokeWidth={1} strokeDasharray="2 3" />
}

/** The colour a light's, camera's, board's or frame's aim is drawn in. */
const aimColour = (s: PlanSymbol) => (s.kind === 'camera' ? (s.active ? ACTIVE_CAMERA : CAMERA) : LIGHT)

/**
 * Where a light or camera is aimed (spec 7.5, 7.6): an aimed one's target dot with a dashed line to it; a free one's short direction tick
 * along its heading. A sun or moon has neither (it shines from the sky toward the origin).
 */
function Aim({ s, local }: { s: PlanSymbol; local: (p: PlanPoint) => Local }) {
  if (!s.aimable) return null
  const colour = aimColour(s)
  const at = local(s.at)
  if (s.target) {
    const t = local({ x: s.target.x, z: s.target.z })
    return (
      <g>
        <line data-testid={`aim-line-${s.id}`} x1={at.x} y1={at.y} x2={t.x} y2={t.y} stroke={colour} strokeWidth={1.5} strokeDasharray="5 4" strokeOpacity={0.9} />
        <circle data-testid={`target-dot-${s.id}`} data-x={t.x} data-y={t.y} cx={t.x} cy={t.y} r={6} fill="white" stroke={colour} strokeWidth={2.5} />
        {/* The aimed mark on the symbol itself (aim-lock design, rule 10): a small ring and dot beside it, toward its target's side. */}
        <g data-testid={`aimed-mark-${s.id}`} transform={`translate(${at.x + 12} ${at.y - 12})`}>
          <circle r={5} fill="white" stroke={colour} strokeWidth={1.5} />
          <circle r={1.8} fill={colour} />
        </g>
      </g>
    )
  }
  const h = directionOfYaw(s.yaw)
  return (
    <line
      data-testid={`direction-tick-${s.id}`}
      x1={at.x + h.x * TICK_FROM_PX}
      y1={at.y + h.z * TICK_FROM_PX}
      x2={at.x + h.x * (TICK_FROM_PX + DIRECTION_TICK_PX)}
      y2={at.y + h.z * (TICK_FROM_PX + DIRECTION_TICK_PX)}
      stroke={colour}
      strokeWidth={3}
      strokeLinecap="round"
    />
  )
}

/** While an aimed light or camera, or its target, is dragged: the distance from it to its target (metres), on its dashed line. */
function TargetDistance({ s, local }: { s: PlanSymbol; local: (p: PlanPoint) => Local }) {
  if (!s.target) return null
  const a = local(s.at)
  const b = local({ x: s.target.x, z: s.target.z })
  const d = distanceToTarget({ x: s.at.x, y: s.height, z: s.at.z }, s.target)
  return (
    <text data-testid="target-distance" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 + 18} textAnchor="middle" fontSize={13} fontWeight={700} fill={SELECTION} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
      {`${d.toFixed(2)} m`}
    </text>
  )
}

/** A plan drag's running Fine scale per floor axis. */
const floorScale = () => ({ x: dragScaler(), z: dragScaler() })

/**
 * The selected aimed light's or camera's target dot as a handle (a 44 px target): dragging it moves the target on the floor (its height
 * kept; Fine and Snap as for any plan drag, with the live readout) and the object turns to follow; one undo step when the finger lifts (none
 * if it did not move). Drawn only for the selected object, so a target on an object does not cover that object for the other lights and cameras.
 */
function TargetHandle({ s, view, rect, local }: { s: PlanSymbol; view: PlanView; rect: Rect; local: (p: PlanPoint) => Local }) {
  const drag = useRef<{ pointerId: number; from: { x: number; y: number }; start: PlanPoint; y: number; mpp: number; scale: { x: DragScaler; z: DragScaler }; last: Vec3 | null } | null>(null)
  useReadoutClearedOnUnmount(drag)
  if (!s.target) return null
  const t = local({ x: s.target.x, z: s.target.z })
  const onPointerDown = (e: ReactPointerEvent) => {
    if (drag.current || !s.target) return
    e.stopPropagation()
    e.preventDefault()
    drag.current = { pointerId: e.pointerId, from: { x: e.clientX, y: e.clientY }, start: { x: s.target.x, z: s.target.z }, y: s.target.y, mpp: view.metresPerPixel, scale: floorScale(), last: null }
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
    const p = movedOnPlan(d.start, d.from, { x: e.clientX, y: e.clientY }, d.mpp, { snapStep: snap ? editor.translateStep : null, scale: d.scale, fine })
    // The readout shows where the target went, after the scene's bounds held it (ruling R8).
    const inside = previewTarget(s.id, { x: p.x, y: d.y, z: p.z })
    d.last = inside
    if (inside) editor.setDragReadout(formatDragReadout({ kind: 'move', delta: { x: inside.x - d.start.x, y: 0, z: inside.z - d.start.z } }, fine, snap), { x: e.clientX, y: e.clientY })
  }
  const onPointerEnd = (e: ReactPointerEvent) => {
    const d = drag.current
    if (d?.pointerId !== e.pointerId) return
    drag.current = null
    useEditorStore.getState().setDragReadout(null)
    const commit = e.type !== 'pointercancel'
    // Dropped on a prop or model: the target takes its top, no higher than 1.6 m (aim-lock design, rule 8); on empty floor its height stays.
    const onSubject = commit && d.last ? subjectHeightAt(d.last) : null
    if (d.last && onSubject !== null) previewTarget(s.id, { x: d.last.x, y: onSubject, z: d.last.z })
    endTargetPreview(commit)
  }
  return (
    <g
      role="button"
      aria-label={`Target of ${s.name}`}
      data-x={t.x + rect.x}
      data-y={t.y + rect.y}
      className="pointer-events-auto cursor-grab outline-none"
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
    >
      <circle cx={t.x} cy={t.y} r={22} fill="transparent" />
      <circle cx={t.x} cy={t.y} r={8} fill="white" stroke={SELECTION} strokeWidth={2.5} />
    </g>
  )
}

/** The angle a corner snaps to from the wall's other end (degrees), as when drawing (WallTool): always, apart from with Fine (ruling R5). */
const WALL_ANGLE_STEP_DEG = 15

/**
 * The selected wall's corner handles (spec 7.5; M3 Task 5), 44 px targets on its two ends. Dragging one moves that corner and every wall
 * end that shares it (`moveCorner`), so walls drawn as a chain stay joined; the walls follow live, and the drag is one undo step when the
 * finger lifts (none if it did not move, nor when it would leave a wall with no length). The corner snaps onto another wall's end within
 * 15 cm, else to 15 degree steps from the wall's other end, whatever the Snap toggle; Fine (the toggle, or Shift held) frees the angle, and
 * the ends still snap (ruling R5). Moving the wall's middle is a plain plan drag (PlanControls).
 */
function WallCorners({ wall, view, rect, local }: { wall: WallNode; view: PlanView; rect: Rect; local: (p: PlanPoint) => Local }) {
  return (
    <g>
      <CornerHandle wall={wall} end="start" view={view} rect={rect} local={local} />
      <CornerHandle wall={wall} end="end" view={view} rect={rect} local={local} />
    </g>
  )
}

function CornerHandle({ wall, end, view, rect, local }: { wall: WallNode; end: 'start' | 'end'; view: PlanView; rect: Rect; local: (p: PlanPoint) => Local }) {
  const drag = useRef<{ pointerId: number; from: { x: number; y: number }; corner: FloorPoint; other: FloorPoint; except: string[]; mpp: number; to: FloorPoint | null } | null>(null)
  const corner = wall[end]
  const live = wallCornerDragging()
  const shown = live && live.from.x === corner.x && live.from.z === corner.z ? live.to : corner
  const at = local(shown)
  const onPointerDown = (e: ReactPointerEvent) => {
    if (drag.current) return
    e.stopPropagation()
    e.preventDefault()
    const doc = useDocumentStore.getState().doc
    // The walls meeting at this corner are not snapped to: their own ends would give them no length.
    const except = jointsAt(doc, corner).map((j) => j.wallId)
    drag.current = { pointerId: e.pointerId, from: { x: e.clientX, y: e.clientY }, corner: { ...corner }, other: { ...(end === 'start' ? wall.end : wall.start) }, except, mpp: view.metresPerPixel, to: null }
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // Not capturable (a synthetic event): the moves still come to the handle.
    }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (d?.pointerId !== e.pointerId) return
    // The corner follows the finger 1:1 (no Fine scaling, no move step): walls keep their own snapping.
    const p = { x: d.corner.x + (e.clientX - d.from.x) * d.mpp, z: d.corner.z + (e.clientY - d.from.y) * d.mpp }
    const step = dragKeys(e).fine ? 0 : WALL_ANGLE_STEP_DEG
    const doc = useDocumentStore.getState().doc
    // Held inside the scene's bounds, as `moveCorner` stores it.
    d.to = clampFloorToBounds(snapWallPoint(p, d.other, wallEnds(doc, d.except), step), doc.bounds)
    previewWallCorner(d.corner, d.to)
  }
  const onPointerEnd = (e: ReactPointerEvent) => {
    const d = drag.current
    if (d?.pointerId !== e.pointerId) return
    drag.current = null
    endWallCorner(d.corner, e.type !== 'pointercancel' ? d.to : null)
  }
  return (
    <g
      role="button"
      aria-label={`Corner of ${wall.name} at its ${end}`}
      data-x={at.x + rect.x}
      data-y={at.y + rect.y}
      className="pointer-events-auto cursor-grab outline-none"
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
    >
      <circle cx={at.x} cy={at.y} r={22} fill="transparent" />
      <rect x={at.x - 7} y={at.y - 7} width={14} height={14} rx={2} fill="white" stroke={SELECTION} strokeWidth={2.5} />
    </g>
  )
}

/** Where the next add from the Add button goes (a tapped floor point): a cross in a ring. */
function AddPoint({ at }: { at: Local }) {
  return (
    <g data-testid="add-point" transform={`translate(${at.x} ${at.y})`}>
      <circle r={9} fill="none" stroke={SELECTION} strokeWidth={1.5} strokeDasharray="3 2" />
      <path d="M -14 0 L 14 0 M 0 -14 L 0 14" stroke={SELECTION} strokeWidth={1.5} strokeLinecap="round" />
    </g>
  )
}

/** The selection: the outline of the selected object seen from above (its footprint), or a ring around a light's or camera's symbol. */
function Selection({ id, symbols, local }: { id: string; symbols: PlanSymbol[]; local: (p: PlanPoint) => Local }) {
  const symbol = symbols.find((s) => s.id === id)
  if (symbol?.kind === 'board' || symbol?.kind === 'frame') {
    // A board's panel: a wide band along its line.
    const a = local(symbol.a)
    const b = local(symbol.b)
    return <line data-testid={`selection-${id}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={SELECTION} strokeOpacity={0.35} strokeWidth={18} strokeLinecap="round" />
  }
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
 * Dragging it turns the object about the vertical by the angle the finger sweeps round the object's centre on the screen, 1:1 (`turnedOnPlan`):
 * a tenth of it with Fine (the toggle, or Shift held), in whole rotate steps from the starting yaw with Snap (the toggle, or Ctrl or Cmd
 * held), with a live readout; one undo step per drag. The arrow keys turn it by the rotate step. A sun has none (where it stands is what
 * aims it).
 */
function RotateHandle({ id, symbols, view, rect, local }: { id: string; symbols: PlanSymbol[]; view: PlanView; rect: Rect; local: (p: PlanPoint) => Local }) {
  const turning = useRef<{ pointerId: number; startYaw: number; tracker: AngleTracker; scale: DragScaler; toTracker: (clientX: number, clientY: number) => { x: number; y: number } } | null>(null)
  useReadoutClearedOnUnmount(turning)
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

  const turnBy = (e: ReactPointerEvent) => {
    const t = turning.current
    const o = getObject(id)
    if (!t || !o) return
    const editor = useEditorStore.getState()
    const { fine, snap } = dragKeys(e)
    const at = { x: e.clientX, y: e.clientY }
    const r = turnedOnPlan(t.startYaw, t.tracker.move(t.toTracker(e.clientX, e.clientY)), { snapStep: snap ? degToRad(editor.rotateStepDeg) : null, scale: t.scale, fine })
    turnOnFloor(o, r.yaw)
    editor.setDragReadout(formatDragReadout({ kind: 'turn', radians: r.turn }, fine, snap), at)
    objectChanged()
  }
  const end = () => {
    turning.current = null
    useEditorStore.getState().setDragReadout(null)
    const o = getObject(id)
    if (o) commitPlanEdit(id, o)
    objectChanged()
  }
  const onPointerDown = (e: ReactPointerEvent) => {
    if (turning.current) return
    const o = getObject(id)
    if (!o) return
    e.stopPropagation()
    e.preventDefault()
    // The turn is about the object's position (its origin, which it turns about), not the middle of its outline the handle is drawn from;
    // they differ only for an object whose origin is off its footprint's centre. The angle is measured on the floor, in the press's pixels
    // (so the tracker's dead zone stays 8 px), so a pan or zoom by another finger mid-turn does not move the centre.
    const c = worldPositionOf(o)
    const mpp = useEditorStore.getState().planView.metresPerPixel
    const toTracker = (clientX: number, clientY: number) => {
      const f = screenToPlan(useEditorStore.getState().planView, rect, { x: clientX, y: clientY })
      // Plan +X is to the right and +Z down the screen, as the page's x and y.
      return { x: f.x / mpp, y: f.z / mpp }
    }
    const centre = { x: c.x / mpp, y: c.z / mpp }
    turning.current = { pointerId: e.pointerId, startYaw: yawOf(o), tracker: angleTracker(centre, toTracker(e.clientX, e.clientY)), scale: dragScaler(), toTracker }
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId)
    } catch {
      // Not capturable (a synthetic event): the moves still come to the handle.
    }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    if (turning.current?.pointerId !== e.pointerId) return
    turnBy(e)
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
    // One rotate step from where it is (as Snap counts from the start, not to a grid).
    const stepRad = degToRad(useEditorStore.getState().rotateStepDeg)
    turnOnFloor(o, yawFromHandle({ x: 0, z: 0 }, directionOfYaw(yawOf(o) + by * stepRad)))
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

/**
 * The scene's bounds (M3 Task 5b): a 1.5 px dashed rectangle in the grid's axis colour at their floor corners, and the paper outside it
 * darkened by about 4% (the whole overlay less the rectangle, black at 4%). Under everything else the overlay draws.
 */
function Bounds({ view, rect }: { view: PlanView; rect: Rect }) {
  const bounds = useDocumentStore((s) => s.doc.bounds)
  const r = planBoundsRect(view, rect, bounds)
  const [l, t, w, h] = [r.left - rect.x, r.top - rect.y, r.right - r.left, r.bottom - r.top]
  return (
    <g data-testid="plan-bounds" data-left={r.left} data-top={r.top} data-right={r.right} data-bottom={r.bottom}>
      <path
        data-testid="plan-bounds-tint"
        d={`M 0 0 H ${rect.width} V ${rect.height} H 0 Z M ${l} ${t} H ${l + w} V ${t + h} H ${l} Z`}
        fill="#000000"
        fillOpacity={OUTSIDE_TINT}
        fillRule="evenodd"
      />
      <rect data-testid="plan-bounds-outline" x={l} y={t} width={w} height={h} fill="none" stroke={BOUNDS_LINE} strokeWidth={1.5} strokeDasharray="6 4" />
    </g>
  )
}

/** A scale bar at the bottom left of the visible scene: the longest round length up to `SCALE_BAR_MAX_PX`, labelled. */
/** The scale bar's length and where it is drawn (overlay pixels): 16 px in from the bottom left of the visible plan. The Fit button follows it. */
function scaleBarPlace(view: PlanView, rect: Rect, area: Rect | null) {
  const bar = scaleBarLength(view.metresPerPixel, SCALE_BAR_MAX_PX)
  const left = (area ? Math.max(area.x, rect.x) : rect.x) - rect.x + 16
  const bottom = (area ? Math.min(area.y + area.height, rect.y + rect.height) : rect.y + rect.height) - rect.y - 16
  return { bar, left, bottom }
}

function ScaleBar({ place: { bar, left, bottom } }: { place: ReturnType<typeof scaleBarPlace> }) {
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
