import { TransformControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react'
import * as THREE from 'three'
import { formatDragReadout } from '../core/math/fineDrag'
import { degToRad, SCALE_STEP } from '../core/math/snap'
import { hasTarget } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot } from '../store/resolvedNode'
import { aimLive } from './aimLive'
import { commitTransform, holdBottom, holdInBounds, readTransform, restoreTransform } from './commitTransform'
import type { Transform } from '../core/schema/types'
import { debugNote } from './debugNote'
import { fineDrag } from './fineGizmo'
import { requestFrame } from './frames'
import { useGestureElement } from './gesturePointers'
import { getObject, subscribeRegistry } from './objectRegistry'
import { NEAR_MISS_PX, PICKER_WIDTH, widenPickers } from './gizmoPickers'
import { grabNearMiss, orientPlaneBeforePress } from './gizmoPress'
import { EDITOR_ONLY } from './metering'
import { invalidateShadows } from './ShadowFitter'
import { claimTap } from './tap'
import { useDisposeControls } from './useDisposeControls'
import { editorGizmoPointer, type GizmoPointer } from './views/pointer'
import { editorRectOnPage } from './views/viewState'

function useSelectedObject() {
  const selectedId = useEditorStore((s) => s.selectedId)
  const get = useCallback(() => (selectedId === null ? undefined : getObject(selectedId)), [selectedId])
  return { selectedId, object: useSyncExternalStore(subscribeRegistry, get) }
}

const coarsePointer = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

/** What the gizmo reads of three-stdlib's TransformControls during a drag (public fields, untyped in drei's ref). */
type DragInternals = { axis: string | null; eye: THREE.Vector3; camera: THREE.Camera }

const WORLD_AXES: Record<string, THREE.Vector3> = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) }
const centre = new THREE.Vector3()

/** Where an object's origin (the gizmo's centre) is in the editor view, in pixels from its top left. */
function editorPxOf(object: THREE.Object3D, camera: THREE.Camera, canvas: HTMLCanvasElement): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect()
  const editor = editorRectOnPage(rect) ?? { width: rect.width, height: rect.height }
  camera.updateMatrixWorld()
  object.getWorldPosition(centre).project(camera)
  return { x: ((centre.x + 1) / 2) * editor.width, y: ((1 - centre.y) / 2) * editor.height }
}

export function Gizmo() {
  const [controls, setControls] = useState<ComponentRef<typeof TransformControls> | null>(null)
  const canvas = useThree((s) => s.gl.domElement)
  const events = useThree((s) => s.events)
  // A drag follows only the pointer (finger, pen or mouse) whose press started it; a press that hits no handle takes nothing (see
  // gesturePointers.ts). Given to drei in place of the element it would pick itself (the events' element, else the canvas).
  const listenOn = (events.connected as HTMLElement | undefined) ?? canvas
  const current = useRef<{ dragging?: boolean; axis?: string | null } | null>(null)
  const tookUp = useCallback(() => {
    debugNote('gizmo', 'after a press', () => ({ dragging: current.current?.dragging === true, axis: current.current?.axis ?? null }))
    return current.current?.dragging === true
  }, [])
  // A drag dropped by a press-and-hold (hold.ts) leaves no trace: the object goes back where it was, so its commit adds no undo step.
  const dragged = useRef<{ id: string; object: THREE.Object3D } | null>(null)
  /** The object's transform when a Scale drag started: its lowest point is kept there (size-in-metres design, rule 3). */
  const scaleStart = useRef<Transform | null>(null)
  // Fine, Snap counted from the drag's start, and the swept-angle turn (fineGizmo.ts), fed the pointer as given to three.
  const [fine] = useState(fineDrag)
  const pointer = useRef<GizmoPointer | null>(null)
  // Whether the readout shown is this gizmo's drag's (the plan's drags show theirs too).
  const showing = useRef(false)
  const endDrag = useCallback(() => {
    fine.end()
    scaleStart.current = null
    if (showing.current) useEditorStore.getState().setDragReadout(null)
    showing.current = false
  }, [fine])
  const dropped = useCallback(() => {
    endDrag()
    const d = dragged.current
    if (!d) return
    restoreTransform(d.id, d.object)
    invalidateShadows()
    requestFrame()
  }, [endDrag])
  const standIn = useGestureElement(listenOn, false, tookUp, dropped, 'gizmo')
  // The gizmo is an editor aid: a metered render and the camera view leave it out. It is grabbed in the editor view's coordinates, not the
  // whole canvas's (three-stdlib calls its own `getPointer` for every press, hover and move).
  const setEditorControls = useCallback(
    (c: ComponentRef<typeof TransformControls> | null) => {
      current.current = c as unknown as { dragging?: boolean; axis?: string | null } | null
      if (c) {
        c.userData[EDITOR_ONLY] = true
        // A press near a handle grabs it from there (grabNearMiss): the page point given to three, and recorded, is moved by `offset`.
        const offset = { dx: 0, dy: 0 }
        ;(c as unknown as { getPointer: (e: PointerEvent) => { x: number; y: number; button: number } }).getPointer = editorGizmoPointer(
          canvas,
          (p) => {
            pointer.current = p
          },
          () => offset,
        )
        // A press with no hover before it (every touch) must start the drag on the plane for the handle it picks, not the last frame's.
        orientPlaneBeforePress(c)
        // Wider grab areas (2.5x on touch, 1.5x with a mouse), and a press that misses every handle grabs the nearest one within
        // 24 px (a finger) or 10 px (a mouse). It then counts as taken (onMouseDown below): the selection stays.
        widenPickers((c as unknown as { gizmo: Parameters<typeof widenPickers>[0] }).gizmo, coarsePointer() ? PICKER_WIDTH.touch : PICKER_WIDTH.mouse)
        grabNearMiss(c, { offset, radiusPx: (type) => (type === 'mouse' ? NEAR_MISS_PX.mouse : NEAR_MISS_PX.touch) })
      }
      setControls(c)
    },
    [canvas],
  )
  useDisposeControls(controls)
  // A gizmo gone mid-drag (deselected, read-only, the plan) leaves no drag and no readout behind.
  useEffect(() => endDrag, [controls, endDrag])
  const { selectedId, object } = useSelectedObject()
  const mode = useEditorStore((s) => s.gizmoMode)
  const snap = useEditorStore((s) => s.snapEnabled)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const lightType = useDocumentStore((s) => {
    const n = selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) ? s.doc.nodes[selectedId] : undefined
    return n?.kind === 'light' ? n.lightType : null
  })
  // A camera, and a bounce board or diffusion frame (whose size is a standard one), have no size to scale either.
  const isCamera = useDocumentStore((s) => selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) && ['camera', 'board', 'frame'].includes(s.doc.nodes[selectedId]?.kind ?? ''))
  const isWall = useDocumentStore((s) => selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) && s.doc.nodes[selectedId]?.kind === 'wall')
  const aimed = useDocumentStore((s) => {
    if (selectedId === null || !Object.hasOwn(s.doc.nodes, selectedId)) return false
    const n = resolveNode(s.doc, activeShot(), selectedId)
    return hasTarget(n) && n.target !== null
  })
  // The plan moves and turns objects by direct drags and its rotate handle (PlanControls, PlanOverlay): no gizmo there.
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  useLayoutEffect(() => {
    dragged.current = selectedId !== null && object ? { id: selectedId, object } : null
  }, [selectedId, object])
  if (readOnly || plan || selectedId === null || !object) return null
  // A light or a camera has no size to scale, and a sun is aimed by where it is, not by turning it: those show the move handles instead.
  // A wall (M3 Task 5) is shaped by its corners in the plan: the move handle only, along the floor.
  // An aimed light or camera is turned by its target (aim-lock design, rule 4): in Rotate mode it shows the move handles too.
  const shown = isWall || ((lightType !== null || isCamera) && mode === 'scale') || ((lightType === 'sun' || aimed) && mode === 'rotate') ? 'translate' : mode
  return (
    <TransformControls
      ref={setEditorControls}
      domElement={standIn}
      object={object}
      mode={shown}
      showY={!isWall}
      size={coarsePointer() ? 1.6 : 1}
      // Moves and turns snap in steps from the drag's start (fineGizmo.ts), not to three's world grid; scale keeps three's snapping.
      translationSnap={null}
      rotationSnap={null}
      scaleSnap={snap ? SCALE_STEP : null}
      // three.js fires mouseDown for any hit on a handle, so a tap on it counts as taken by the gizmo.
      onMouseDown={() => {
        claimTap()
        const c = controls as unknown as DragInternals | null
        const p = pointer.current
        if (c && p) fine.start(object, shown, p.editorPx, editorPxOf(object, c.camera, canvas))
        scaleStart.current = shown === 'scale' ? readTransform(object) : null
      }}
      // Dragging moves the object without a document change: its shadow follows.
      onObjectChange={() => {
        const c = controls as unknown as DragInternals | null
        const p = pointer.current
        const s = useEditorStore.getState()
        const fineOn = s.fineEnabled || p?.shift === true
        const snapOn = s.snapEnabled || p?.ctrl === true
        // Fine and Snap first: the bounds and the aim below act on where the object is going.
        const change =
          c && p
            ? fine.update(object, {
                pointerPx: p.editorPx,
                fine: fineOn,
                snap: snapOn,
                moveStep: s.translateStep,
                turnStepRad: degToRad(s.rotateStepDeg),
                axis: c.axis,
                // The gizmo works in world space: a ring turns about a world axis; the outer ring ('E') about the eye.
                rotationAxisWorld: (c.axis !== null ? WORLD_AXES[c.axis] : undefined) ?? c.eye,
                eyeWorld: c.eye,
              })
            : null
        // A move is held inside the scene's bounds, as the commit stores it (M3 Task 5b). Moving an aimed light or camera turns it to keep
        // facing its target (spec 7.6); an aimed one is never turned directly (aim-lock design: Rotate shows move handles).
        if (shown === 'translate') {
          holdInBounds(selectedId, object)
          aimLive(selectedId, object)
        }
        // A resize grows the object from where it stands: its lowest point stays (size-in-metres design, rule 3).
        if (shown === 'scale' && scaleStart.current) holdBottom(selectedId, object, scaleStart.current)
        // The readout shows the change the user gets: a move as the object now is, after the bounds held it (ruling R8).
        const shownChange = change?.kind === 'move' ? fine.movedSoFar(object) : change
        if (shownChange) {
          s.setDragReadout(formatDragReadout(shownChange, fineOn, snapOn), p?.page)
          showing.current = true
        }
        invalidateShadows()
      }}
      onMouseUp={() => {
        endDrag()
        commitTransform(selectedId, object)
      }}
    />
  )
}
