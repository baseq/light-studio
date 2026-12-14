import { useEffect, useState } from 'react'
import { clampFloorToBounds } from '../../core/scene/bounds'
import { jointsAt, snapWallPoint, wallEnds } from '../../core/scene/walls'
import type { FloorPoint } from '../../core/schema/types'
import { planToScreen } from '../../core/view/plan'
import { planRect, planTool, setPlanTool, type PlanTool } from '../../engine/plan/planScene'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { addWall } from '../actions'
import { Button } from '../components/ui/button'
import { PLAN_INK } from './planInk'

/** Two taps within this long (ms) and `DOUBLE_TAP_PX` of each other are a double-tap: it ends wall mode. */
export const DOUBLE_TAP_MS = 400
export const DOUBLE_TAP_PX = 30
/**
 * The angle a drawn wall snaps to (degrees), whatever the Snap toggle; Fine (the toggle, or Shift held) frees it. Ends always snap onto other
 * walls' ends (`snapWallPoint`). Ruling R5: walls keep their own snapping.
 */
const ANGLE_STEP_DEG = 15

const SELECTION = PLAN_INK.selection
const PAPER = PLAN_INK.paper

/** What the wall tool keeps between presses. */
type ToolState = {
  /** Where the press went down. */
  pressAt: FloorPoint | null
  /** The end of the last wall drawn: a tap continues the chain from here. */
  chainEnd: FloorPoint | null
  /** The last tap (for a double-tap), and when it came. */
  lastTap: { at: FloorPoint; time: number } | null
  /** Set when the tool is taken off the plan (wall mode ended): a gesture still under way then draws nothing. */
  disposed: boolean
}

/** The wall being drawn, as it would be drawn now. */
type Preview = { start: FloorPoint; end: FloorPoint }

const doc = () => useDocumentStore.getState().doc
const angleStep = (fine: boolean) => (fine ? 0 : ANGLE_STEP_DEG)

/** A point held inside the scene's bounds, as a wall's end is stored (`addNode`). */
const inBounds = (p: FloorPoint): FloorPoint => clampFloorToBounds(p, doc().bounds)

/**
 * A drag from `from` to `to`: its start snapped onto a wall end near it, its end onto one, else to the angle step from the start (none with
 * `fine`); both held inside the scene's bounds.
 */
function draggedWall(from: FloorPoint, to: FloorPoint, fine: boolean): Preview {
  const ends = wallEnds(doc())
  const start = inBounds(snapWallPoint(from, null, ends))
  return { start, end: inBounds(snapWallPoint(to, start, ends, angleStep(fine))) }
}

/**
 * The plan's wall tool (spec 7.5; M3 Task 5), while wall mode is on (the Set stage's "Wall"): it takes the plan's one-finger presses
 * (PlanControls' `planTool`).
 *
 * - **Press, drag, lift** draws one wall from where the finger went down to where it came up; each end snaps onto another wall's end within
 *   15 cm (so they share the corner), else the far end to 15 degree steps from the near one, whatever the Snap toggle (Fine, the toggle or
 *   Shift held, frees the angle). The wall being drawn is shown with its length.
 * - **A tap** after a wall continues the chain: a wall from the last wall's end to the tap (snapped the same way). A tap with no wall drawn
 *   yet, or one that would make a wall of no length, creates nothing. A chain may cross itself.
 * - **A double-tap** (two taps within 400 ms and 30 px) or **Done** ends wall mode; the double-tap's first tap still places its wall.
 *
 * Each wall is one undo step; nothing is selected while drawing. A banner says what is going on. Holds, selection, the add point and
 * one-finger panning are off meanwhile (see the editor store's `wallMode`); two fingers still pan and pinch.
 */
export function WallTool({ top = 8 }: { top?: number }) {
  const wallMode = useEditorStore((s) => s.wallMode)
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  return wallMode && plan ? <ActiveWallTool top={top} /> : null
}

function ActiveWallTool({ top }: { top: number }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [chainEnd, setChainEnd] = useState<FloorPoint | null>(null)
  // Made once per mount and kept (a lazy state, never discarded as a memo may be): the chain lives in it.
  const [tool] = useState(() => makeTool(setPreview, setChainEnd))
  // StrictMode-safe: set in an effect, cleared by its cleanup (only while it is still this tool), which also disposes it so that a gesture
  // still under way when wall mode ends adds nothing (PlanControls cancels such a gesture too).
  useEffect(() => {
    tool.setDisposed(false)
    setPlanTool(tool)
    return () => {
      tool.setDisposed(true)
      if (planTool() === tool) setPlanTool(null)
    }
  }, [tool])
  // The chain's end is shown only while a wall still ends there (as the tool continues from it): an undo of the last wall takes it away.
  const liveEnd = useDocumentStore((s) => chainEnd !== null && jointsAt(s.doc, chainEnd).length > 0)
  return (
    <>
      <WallPreview preview={preview} chainEnd={liveEnd ? chainEnd : null} />
      <div className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4" style={{ top }}>
        <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-border bg-card/95 py-1 pr-1 pl-4 text-sm shadow-md backdrop-blur-sm">
          <span role="status">Drawing walls · double-tap to finish</span>
          <Button className="h-11 rounded-full px-5" onClick={() => useEditorStore.getState().setWallMode(false)}>
            Done
          </Button>
        </div>
      </div>
    </>
  )
}

/** The plan tool, and how its owner disposes of it (a gesture under way then draws nothing) or takes it back into use (StrictMode). */
type WallPlanTool = PlanTool & { setDisposed(disposed: boolean): void }

/** The wall tool's gesture handling and its state (see `WallTool`); `setPreview` and `setChainEnd` show what it is doing. */
function makeTool(setPreview: (p: Preview | null) => void, setChainEnd: (p: FloorPoint | null) => void): WallPlanTool {
  const state: ToolState = { pressAt: null, chainEnd: null, lastTap: null, disposed: false }
  const setChain = (p: FloorPoint | null) => {
    state.chainEnd = p
    setChainEnd(p)
  }
  // The chain goes on from its last wall's end only while a wall still ends there (an undo may have taken it away).
  const liveChainEnd = () => (state.chainEnd && jointsAt(doc(), state.chainEnd).length > 0 ? state.chainEnd : null)
  const onTap = (at: FloorPoint, fine: boolean) => {
    const time = performance.now()
    const last = state.lastTap
    const mpp = useEditorStore.getState().planView.metresPerPixel
    if (last && time - last.time <= DOUBLE_TAP_MS && Math.hypot(at.x - last.at.x, at.z - last.at.z) / mpp <= DOUBLE_TAP_PX) {
      state.lastTap = null
      useEditorStore.getState().setWallMode(false)
      return
    }
    state.lastTap = { at, time }
    const from = liveChainEnd()
    if (!from) return setChain(null)
    const end = inBounds(snapWallPoint(at, from, wallEnds(doc()), angleStep(fine)))
    if (addWall(from, end) !== null) setChain(end)
  }
  return {
    setDisposed(disposed) {
      state.disposed = disposed
      if (disposed) state.pressAt = null
    },
    press(at) {
      if (!state.disposed) state.pressAt = at
    },
    drag(at, fine) {
      if (state.pressAt && !state.disposed) setPreview(draggedWall(state.pressAt, at, fine))
    },
    release(at, tap, fine) {
      const from = state.pressAt
      state.pressAt = null
      if (state.disposed) return
      setPreview(null)
      if (tap) return onTap(at, fine)
      state.lastTap = null
      if (!from) return
      const w = draggedWall(from, at, fine)
      if (addWall(w.start, w.end) !== null) setChain(w.end)
    },
    cancel() {
      state.pressAt = null
      if (!state.disposed) setPreview(null)
    },
  }
}

/** Over the plan: the wall being drawn (a thick dashed line, its length written beside it) and the end a tap would continue from. */
function WallPreview({ preview, chainEnd }: { preview: Preview | null; chainEnd: FloorPoint | null }) {
  const view = useEditorStore((s) => s.planView)
  const rect = planRect()
  if (!rect || rect.width <= 0 || rect.height <= 0 || (!preview && !chainEnd)) return null
  const local = (p: FloorPoint) => {
    const s = planToScreen(view, rect, p)
    return { x: s.x - rect.x, y: s.y - rect.y }
  }
  const a = preview && local(preview.start)
  const b = preview && local(preview.end)
  const c = chainEnd && local(chainEnd)
  const length = preview ? Math.hypot(preview.end.x - preview.start.x, preview.end.z - preview.start.z) : 0
  return (
    <svg className="pointer-events-none absolute z-[6] select-none" style={{ left: rect.x, top: rect.y }} width={rect.width} height={rect.height} data-testid="wall-tool">
      {c && <circle data-testid="wall-chain-end" cx={c.x} cy={c.y} r={7} fill="white" stroke={SELECTION} strokeWidth={2.5} />}
      {a && b && (
        <g data-testid="wall-preview">
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={SELECTION} strokeWidth={6} strokeOpacity={0.55} strokeLinecap="round" strokeDasharray="10 6" />
          <circle cx={a.x} cy={a.y} r={5} fill={SELECTION} />
          <circle cx={b.x} cy={b.y} r={5} fill={SELECTION} />
          <text data-testid="wall-preview-length" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 12} textAnchor="middle" fontSize={13} fontWeight={700} fill={SELECTION} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
            {`${length.toFixed(2)} m`}
          </text>
        </g>
      )}
    </svg>
  )
}
