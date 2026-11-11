import { TransformControls } from '@react-three/drei'
import { useCallback, useSyncExternalStore, type ElementRef } from 'react'
import { degToRad, SCALE_STEP } from '../core/math/snap'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { commitTransform } from './commitTransform'
import { getObject, subscribeRegistry } from './objectRegistry'

type Controls = ElementRef<typeof TransformControls>

let controlsRef: Controls | null = null

/** True while the pointer is over or holding a gizmo handle, so a tap on it is not a tap on empty space. */
export function gizmoEngaged(): boolean {
  if (controlsRef === null) return false
  // three.js declares these private; they are the documented hover/drag state.
  const { dragging, axis } = controlsRef as unknown as { dragging: boolean; axis: string | null }
  return dragging || axis !== null
}

function useSelectedObject() {
  const selectedId = useEditorStore((s) => s.selectedId)
  const get = useCallback(() => (selectedId === null ? undefined : getObject(selectedId)), [selectedId])
  return { selectedId, object: useSyncExternalStore(subscribeRegistry, get) }
}

const coarsePointer = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

export function Gizmo() {
  const { selectedId, object } = useSelectedObject()
  const mode = useEditorStore((s) => s.gizmoMode)
  const snap = useEditorStore((s) => s.snapEnabled)
  const translateStep = useEditorStore((s) => s.translateStep)
  const rotateStepDeg = useEditorStore((s) => s.rotateStepDeg)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const setRef = useCallback((c: Controls | null) => {
    controlsRef = c
  }, [])
  if (readOnly || selectedId === null || !object) return null
  return (
    <TransformControls
      ref={setRef}
      object={object}
      mode={mode}
      size={coarsePointer() ? 1.5 : 1}
      translationSnap={snap ? translateStep : null}
      rotationSnap={snap ? degToRad(rotateStepDeg) : null}
      scaleSnap={snap ? SCALE_STEP : null}
      onMouseUp={() => commitTransform(selectedId, object)}
    />
  )
}
