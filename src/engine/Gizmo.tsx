import { TransformControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react'
import type * as THREE from 'three'
import { degToRad, SCALE_STEP } from '../core/math/snap'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { aimLive } from './aimLive'
import { commitTransform, holdInBounds, restoreTransform } from './commitTransform'
import { debugNote } from './debugNote'
import { requestFrame } from './frames'
import { useGestureElement } from './gesturePointers'
import { getObject, subscribeRegistry } from './objectRegistry'
import { orientPlaneBeforePress } from './gizmoPress'
import { EDITOR_ONLY } from './metering'
import { invalidateShadows } from './ShadowFitter'
import { claimTap } from './tap'
import { useDisposeControls } from './useDisposeControls'
import { editorGizmoPointer } from './views/pointer'

function useSelectedObject() {
  const selectedId = useEditorStore((s) => s.selectedId)
  const get = useCallback(() => (selectedId === null ? undefined : getObject(selectedId)), [selectedId])
  return { selectedId, object: useSyncExternalStore(subscribeRegistry, get) }
}

const coarsePointer = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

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
  const dropped = useCallback(() => {
    const d = dragged.current
    if (!d) return
    restoreTransform(d.id, d.object)
    invalidateShadows()
    requestFrame()
  }, [])
  const standIn = useGestureElement(listenOn, false, tookUp, dropped, 'gizmo')
  // The gizmo is an editor aid: a metered render and the camera view leave it out. It is grabbed in the editor view's coordinates, not the
  // whole canvas's (three-stdlib calls its own `getPointer` for every press, hover and move).
  const setEditorControls = useCallback(
    (c: ComponentRef<typeof TransformControls> | null) => {
      current.current = c as unknown as { dragging?: boolean; axis?: string | null } | null
      if (c) {
        c.userData[EDITOR_ONLY] = true
        ;(c as unknown as { getPointer: (e: PointerEvent) => { x: number; y: number; button: number } }).getPointer = editorGizmoPointer(canvas)
        // A press with no hover before it (every touch) must start the drag on the plane for the handle it picks, not the last frame's.
        orientPlaneBeforePress(c)
      }
      setControls(c)
    },
    [canvas],
  )
  useDisposeControls(controls)
  const { selectedId, object } = useSelectedObject()
  const mode = useEditorStore((s) => s.gizmoMode)
  const snap = useEditorStore((s) => s.snapEnabled)
  const translateStep = useEditorStore((s) => s.translateStep)
  const rotateStepDeg = useEditorStore((s) => s.rotateStepDeg)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const lightType = useDocumentStore((s) => {
    const n = selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) ? s.doc.nodes[selectedId] : undefined
    return n?.kind === 'light' ? n.lightType : null
  })
  // A camera, and a bounce board or diffusion frame (whose size is a standard one), have no size to scale either.
  const isCamera = useDocumentStore((s) => selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) && ['camera', 'board', 'frame'].includes(s.doc.nodes[selectedId]?.kind ?? ''))
  const isWall = useDocumentStore((s) => selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) && s.doc.nodes[selectedId]?.kind === 'wall')
  // The plan moves and turns objects by direct drags and its rotate handle (PlanControls, PlanOverlay): no gizmo there.
  const plan = useEditorStore((s) => s.editorProjection === 'plan')
  useLayoutEffect(() => {
    dragged.current = selectedId !== null && object ? { id: selectedId, object } : null
  }, [selectedId, object])
  if (readOnly || plan || selectedId === null || !object) return null
  // A light or a camera has no size to scale, and a sun is aimed by where it is, not by turning it: those show the move handles instead.
  // A wall (M3 Task 5) is shaped by its corners in the plan: the move handle only, along the floor.
  const shown = isWall || ((lightType !== null || isCamera) && mode === 'scale') || (lightType === 'sun' && mode === 'rotate') ? 'translate' : mode
  return (
    <TransformControls
      ref={setEditorControls}
      domElement={standIn}
      object={object}
      mode={shown}
      showY={!isWall}
      size={coarsePointer() ? 1.5 : 1}
      translationSnap={snap ? translateStep : null}
      rotationSnap={snap ? degToRad(rotateStepDeg) : null}
      scaleSnap={snap ? SCALE_STEP : null}
      // three.js fires mouseDown for any hit on a handle, so a tap on it counts as taken by the gizmo.
      onMouseDown={claimTap}
      // Dragging moves the object without a document change: its shadow follows.
      onObjectChange={() => {
        // A move is held inside the scene's bounds, as the commit stores it (M3 Task 5b). Moving an aimed light or camera turns it to keep
        // facing its target (spec 7.6); turning it directly frees it when committed.
        if (shown === 'translate') {
          holdInBounds(selectedId, object)
          aimLive(selectedId, object)
        }
        invalidateShadows()
      }}
      onMouseUp={() => commitTransform(selectedId, object)}
    />
  )
}
