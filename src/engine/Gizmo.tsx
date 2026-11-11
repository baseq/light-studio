import { TransformControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentRef } from 'react'
import { degToRad, SCALE_STEP } from '../core/math/snap'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { commitTransform } from './commitTransform'
import { getObject, subscribeRegistry } from './objectRegistry'
import { claimTap } from './tap'

function useSelectedObject() {
  const selectedId = useEditorStore((s) => s.selectedId)
  const get = useCallback(() => (selectedId === null ? undefined : getObject(selectedId)), [selectedId])
  return { selectedId, object: useSyncExternalStore(subscribeRegistry, get) }
}

const coarsePointer = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

/**
 * drei never disposes its controls, so every selection would leave the gizmo's geometries on the GPU and its listeners on
 * the canvas. Dispose when the controls go away; reconnect on a re-run (React StrictMode runs effects twice).
 */
function useDisposeWithControls() {
  const canvas = useThree((s) => s.gl.domElement)
  const [controls, setControls] = useState<ComponentRef<typeof TransformControls> | null>(null)
  useEffect(() => {
    if (!controls) return
    controls.connect(canvas)
    return () => controls.dispose()
  }, [controls, canvas])
  return setControls
}

export function Gizmo() {
  const controlsRef = useDisposeWithControls()
  const { selectedId, object } = useSelectedObject()
  const mode = useEditorStore((s) => s.gizmoMode)
  const snap = useEditorStore((s) => s.snapEnabled)
  const translateStep = useEditorStore((s) => s.translateStep)
  const rotateStepDeg = useEditorStore((s) => s.rotateStepDeg)
  const readOnly = useDocumentStore((s) => s.readOnly)
  if (readOnly || selectedId === null || !object) return null
  return (
    <TransformControls
      ref={controlsRef}
      object={object}
      mode={mode}
      size={coarsePointer() ? 1.5 : 1}
      translationSnap={snap ? translateStep : null}
      rotationSnap={snap ? degToRad(rotateStepDeg) : null}
      scaleSnap={snap ? SCALE_STEP : null}
      // three.js fires mouseDown for any hit on a handle, so a tap on it counts as taken by the gizmo.
      onMouseDown={claimTap}
      onMouseUp={() => commitTransform(selectedId, object)}
    />
  )
}
