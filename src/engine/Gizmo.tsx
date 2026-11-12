import { TransformControls } from '@react-three/drei'
import { useCallback, useState, useSyncExternalStore, type ComponentRef } from 'react'
import { degToRad, SCALE_STEP } from '../core/math/snap'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { commitTransform } from './commitTransform'
import { getObject, subscribeRegistry } from './objectRegistry'
import { EDITOR_ONLY } from './metering'
import { invalidateShadows } from './ShadowFitter'
import { claimTap } from './tap'
import { useDisposeControls } from './useDisposeControls'

function useSelectedObject() {
  const selectedId = useEditorStore((s) => s.selectedId)
  const get = useCallback(() => (selectedId === null ? undefined : getObject(selectedId)), [selectedId])
  return { selectedId, object: useSyncExternalStore(subscribeRegistry, get) }
}

const coarsePointer = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

export function Gizmo() {
  const [controls, setControls] = useState<ComponentRef<typeof TransformControls> | null>(null)
  // The gizmo is an editor aid: a metered render leaves it out.
  const setEditorControls = useCallback((c: ComponentRef<typeof TransformControls> | null) => {
    if (c) c.userData[EDITOR_ONLY] = true
    setControls(c)
  }, [])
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
  const isCamera = useDocumentStore((s) => selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) && s.doc.nodes[selectedId]?.kind === 'camera')
  if (readOnly || selectedId === null || !object) return null
  return (
    <TransformControls
      ref={setEditorControls}
      object={object}
      // A light or a camera has no size to scale, and a sun is aimed by where it is, not by turning it: those show the move handles instead.
      mode={((lightType !== null || isCamera) && mode === 'scale') || (lightType === 'sun' && mode === 'rotate') ? 'translate' : mode}
      size={coarsePointer() ? 1.5 : 1}
      translationSnap={snap ? translateStep : null}
      rotationSnap={snap ? degToRad(rotateStepDeg) : null}
      scaleSnap={snap ? SCALE_STEP : null}
      // three.js fires mouseDown for any hit on a handle, so a tap on it counts as taken by the gizmo.
      onMouseDown={claimTap}
      // Dragging moves the object without a document change: its shadow follows.
      onObjectChange={invalidateShadows}
      onMouseUp={() => commitTransform(selectedId, object)}
    />
  )
}
