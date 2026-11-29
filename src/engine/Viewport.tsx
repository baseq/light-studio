import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useRef, type RefObject } from 'react'
import { PCFShadowMap } from 'three'
import { QUALITY_TIERS } from '../core/view/quality'
import { useEditorStore } from '../store/editorStore'
import { EditorOrbitControls } from './EditorOrbitControls'
import { configureKtx2 } from './assets/loaders'
import { CameraPoseRegistrar } from './cameraPose'
import { ObstacleBoxesRegistrar } from './obstacleBoxes'
import { QualityTest } from './QualityTest'
import { Environment } from './Environment'
import { Exposure } from './Exposure'
import { FrameRequester } from './FrameRequester'
import { E2EHook } from './E2EHook'
import { Gizmo } from './Gizmo'
import { GroundPlane } from './GroundPlane'
import { debugNote } from './debugNote'
import { dropGesturePointer } from './gesturePointers'
import { createHoldDetector, noteHold, type HoldPick } from './hold'
import { createIgnoredPointers } from './ignoredPointers'
import { pickScene } from './scenePick'
import { PlanCamera } from './plan/PlanCamera'
import { PlanControls } from './plan/PlanControls'
import { pickPlan, planShown } from './plan/planScene'
import { consumeTouchMoves } from './touchMoves'
import { GridFloor } from './GridFloor'
import { useGraphicsPaused } from './graphicsPaused'
import { EDITOR_ONLY } from './metering'
import { SceneNodes } from './SceneNodes'
import { ShadowFitter } from './ShadowFitter'
import { isTap, notePointerDown, notePointerUp, resetTapClaim, tapClaimed } from './tap'
import { createEditorEvents } from './views/pointer'
import { ViewLayout } from './views/ViewLayout'
import { editorPointer, inEditorView } from './views/viewState'
import { LitSceneMarker, useLitSomewhere } from './views/litSomewhere'
import { WorkLight } from './WorkLight'

/**
 * Whenever a view is Lit (the editor view in Lit view, or the camera view, which is always Lit), or a camera's Auto meters with the lights. three.js 0.187 removed PCFSoftShadowMap (it
 * falls back to PCFShadowMap with a warning), so that is asked for directly. The maps are drawn on request (`ShadowFitter` asks when something
 * changed), not every frame, and once per frame however many views use them: the first render that has the lights draws them.
 */
const LIT_SHADOWS = { type: PCFShadowMap, autoUpdate: false }

/** The work light lights the editor view in Layout view only (it is editor-only, so the camera view never sees it). */
function EditorViewObjects() {
  const layout = useEditorStore((s) => s.viewMode === 'layout')
  return layout ? <WorkLight /> : null
}

/**
 * Inside the canvas: lets the hold detector (outside it) pick with the editor camera, in the editor view's coordinates; in the plan, as a
 * tap there picks (a light's or camera's symbol first) and the floor point under the finger exactly.
 */
function HoldPicker({ pickerRef }: { pickerRef: RefObject<HoldPick | null> }) {
  const camera = useThree((s) => s.camera)
  const canvas = useThree((s) => s.gl.domElement)
  useEffect(() => {
    pickerRef.current = (x, y) => {
      if (planShown()) return pickPlan(x, y)
      const ndc = editorPointer(x, y, canvas.getBoundingClientRect())
      return ndc ? pickScene(camera, ndc) : { nodeId: null, floorPoint: null }
    }
    return () => {
      pickerRef.current = null
    }
  }, [camera, canvas, pickerRef])
  return null
}

/** Where the editor camera orbits around at start. */
const ORBIT_TARGET: [number, number, number] = [0, 0, 0]

/**
 * The canvas and its input. `holdGestures` (the new layout) turns on press-and-hold and right-click in the editor view: they open a ring
 * (the editor store's `ring`), and the pointer held is dropped by the orbit and the gizmo (see hold.ts). Without it (the classic layout) a
 * long press is an ordinary press, as before.
 */
export function Viewport({ holdGestures = false }: { holdGestures?: boolean } = {}) {
  const litSomewhere = useLitSomewhere()
  // The plan (M3): its own camera and input; the orbit and the gizmo stand aside (see EditorOrbitControls and Gizmo).
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  // The pixel ratio is the device's, held to the quality tier's maximum: react-three-fiber resizes the drawing buffer at once when it changes.
  const maxPixelRatio = useEditorStore((s) => QUALITY_TIERS[s.qualityTier].maxPixelRatio)
  const root = useRef<HTMLDivElement>(null)
  const paused = useGraphicsPaused(root)
  const picker = useRef<HoldPick | null>(null)
  useEffect(() => {
    const el = root.current
    if (!el || !holdGestures) return
    // Holds and right-clicks in the editor view only, as all input (the camera view's are ignored; their browser menu is still prevented).
    // In wall mode the plan's presses are the wall tool's (M3 Task 5): a held finger opens no ring (it may be about to draw).
    const inEditor = (x: number, y: number) => {
      if (useEditorStore.getState().wallMode) return false
      const canvas = el.querySelector('canvas')
      return canvas !== null && inEditorView(x, y, canvas.getBoundingClientRect())
    }
    return createHoldDetector(
      el,
      (x, y) => picker.current?.(x, y) ?? { nodeId: null, floorPoint: null },
      (e) => {
        noteHold(e)
        useEditorStore.getState().openRing({ kind: e.nodeId === null ? 'add' : 'object', at: e.client, nodeId: e.nodeId, floorPoint: e.floorPoint, pointerId: e.pointerId })
      },
      dropGesturePointer,
      { accepts: inEditor },
    )
  }, [holdGestures])
  useEffect(() => {
    const el = root.current
    if (!el) return
    // Interaction happens in the editor view only. A pointer that goes down on the canvas outside it (in the camera view) is ignored for its
    // whole life: its press is stopped here in the capture phase, and its moves, release and cancel are stopped at the window in the capture
    // phase, the first stop of every event, so neither react-three-fiber (on its container), nor the orbit controls and the gizmo (which
    // follow moves and releases on the document, whatever the pointer id) ever see it. A finger resting in the camera view therefore cannot
    // move, end or join a gesture made in the editor view. A click after an ignored primary press, and a wheel turn over the camera view,
    // are stopped too. Moves of other pointers are not stopped, so a drag that starts in the editor view carries on over the camera view.
    const outsideEditor = (e: MouseEvent) => {
      const canvas = el.querySelector('canvas')
      return e.target === canvas && canvas !== null && !inEditorView(e.clientX, e.clientY, canvas.getBoundingClientRect())
    }
    const ignored = createIgnoredPointers()
    let ignoredClick = false
    // Deselect on a tap that nothing claimed. R3F's onPointerMissed has a fixed 2 px slop, so decide here
    // with the shared 4 px rule (`isTap`, which node clicks use too). The decision waits a task so node and gizmo handlers run first.
    const onDown = (e: PointerEvent) => {
      if (ignored.down(e.pointerId, outsideEditor(e))) {
        debugNote('viewport', 'press ignored (in the camera view)', () => ({ pointerId: e.pointerId, x: e.clientX, y: e.clientY }))
        e.stopPropagation()
        if (e.isPrimary) ignoredClick = true
        return
      }
      if (e.isPrimary) ignoredClick = false
      resetTapClaim()
      notePointerDown(e.clientX, e.clientY)
    }
    const onUp = (e: PointerEvent) => notePointerUp(e.clientX, e.clientY)
    const swallow = (e: PointerEvent) => {
      if (e.type === 'pointermove' ? ignored.move(e.pointerId) : ignored.end(e.pointerId)) e.stopPropagation()
    }
    // A release lost with the window's focus must not leave the next gesture's moves and release swallowed.
    const onBlur = () => {
      ignored.blur()
      ignoredClick = false
    }
    const onClick = (e: MouseEvent) => {
      if (ignoredClick) {
        ignoredClick = false
        e.stopPropagation()
        return
      }
      if (!isTap()) return
      const { clientX, clientY } = e
      setTimeout(() => {
        if (tapClaimed()) return
        useEditorStore.getState().select(null)
        // In the plan, the floor point tapped is where the Add button adds next, marked there (the tap met nothing, so only the floor). Not
        // in 3D, where nothing would show it: a tap there only deselects, and a hold on the floor adds where it is held.
        if (planShown()) useEditorStore.getState().setAddPoint(picker.current?.(clientX, clientY).floorPoint ?? null)
      }, 0)
    }
    const onWheel = (e: WheelEvent) => {
      if (outsideEditor(e)) e.stopPropagation()
    }
    const stopConsumingTouchMoves = consumeTouchMoves(el)
    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointerup', onUp, true)
    el.addEventListener('click', onClick, true)
    el.addEventListener('wheel', onWheel, true)
    for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, swallow, true)
    window.addEventListener('blur', onBlur)
    return () => {
      stopConsumingTouchMoves()
      window.removeEventListener('blur', onBlur)
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointerup', onUp, true)
      el.removeEventListener('click', onClick, true)
      el.removeEventListener('wheel', onWheel, true)
      for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.removeEventListener(type, swallow, true)
    }
  }, [])
  return (
    <div ref={root} className="light-studio-viewport" style={{ position: 'relative', width: '100%', height: '100%' }}>
      {/* three-stdlib's TransformControls resets the inline touch-action to "" on every pointer up (anywhere on the
          page), after which the browser steals touch drags as pans (pointercancel). A stylesheet rule survives that.
          The canvas also fills its box from the first paint: before react-three-fiber measures it, a canvas is 300 by 150. */}
      <style>{'.light-studio-viewport, .light-studio-viewport * { touch-action: none; } .light-studio-viewport canvas { display: block; width: 100%; height: 100%; }'}</style>
      <Canvas
        dpr={[1, maxPixelRatio]}
        frameloop="demand"
        events={createEditorEvents}
        shadows={litSomewhere ? LIT_SHADOWS : false}
        camera={{ fov: 50, position: [4, 3, 6], near: 0.05, far: 500 }}
        onCreated={({ camera, gl, invalidate }) => {
          camera.lookAt(0, 0, 0)
          invalidate()
          configureKtx2(gl)
        }}
      >
        <ViewLayout />
        <EditorViewObjects />
        <Exposure />
        <Environment />
        <FrameRequester />
        <CameraPoseRegistrar />
        <ObstacleBoxesRegistrar />
        <ShadowFitter />
        {litSomewhere && (
          <>
            <GroundPlane />
            <LitSceneMarker />
          </>
        )}
        <group userData={{ [EDITOR_ONLY]: true }}>
          <GridFloor />
        </group>
        <SceneNodes />
        <Gizmo />
        <E2EHook />
        <HoldPicker pickerRef={picker} />
        <QualityTest />
        <PlanCamera />
        {plan && <PlanControls />}
        <EditorOrbitControls target={ORBIT_TARGET} maxPolarAngle={Math.PI / 2 - 0.02} />
      </Canvas>
      {paused && (
        <div
          role="status"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.6)',
            color: 'white',
          }}
        >
          Graphics paused
        </div>
      )}
    </div>
  )
}
