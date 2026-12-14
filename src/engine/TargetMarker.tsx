import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { hasTarget } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import { parentToWorld } from '../core/scene/world'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { useActiveShot } from '../store/resolvedNode'
import { EDITOR_ONLY } from './metering'
import { getObject } from './objectRegistry'

/** The marker's colour: the selection's amber, as the plan draws its handles. */
const COLOUR = '#ffb02e'
/** The dot's radius (metres): small beside a person, visible across a set. */
const DOT_RADIUS_M = 0.05

/**
 * Where the selected aimed light or camera is aimed, in 3D (aim-lock design, rule 10): a small dot at its target and a thin line to it from
 * the object, drawn over the scene (no depth test) so a target on a surface stays visible. Editor-only: hidden in the camera views and the
 * plan (which draws its own target dot). The line follows the object while it is dragged.
 */
export function TargetMarker() {
  const selectedId = useEditorStore((s) => s.selectedId)
  const shot = useActiveShot()
  const target = useDocumentStore((s) => {
    if (selectedId === null || !Object.hasOwn(s.doc.nodes, selectedId)) return null
    const n = resolveNode(s.doc, shot, selectedId)
    if (!hasTarget(n) || n.target === null) return null
    const w = parentToWorld(s.doc, shot, n.parentId, n.target)
    return `${w.x},${w.y},${w.z}`
  })
  if (selectedId === null || target === null) return null
  const at = target.split(',').map(Number) as [number, number, number]
  return (
    <group name="target-marker" userData={{ [EDITOR_ONLY]: true }}>
      <mesh name="target-marker-dot" position={at} renderOrder={999}>
        <sphereGeometry args={[DOT_RADIUS_M, 16, 12]} />
        <meshBasicMaterial color={COLOUR} depthTest={false} transparent />
      </mesh>
      <MarkerLine id={selectedId} at={at} />
    </group>
  )
}

/** The line from the object to its target. It exists only while the marker is shown, and its GPU resources go with it. */
function MarkerLine({ id, at }: { id: string; at: [number, number, number] }) {
  const line = useMemo(() => {
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, ...at], 3))
    const material = new THREE.LineBasicMaterial({ color: COLOUR, transparent: true, opacity: 0.8, depthTest: false })
    const l = new THREE.Line(geometry, material)
    l.name = 'target-marker-line'
    l.renderOrder = 999
    l.frustumCulled = false
    return l
    // A new line only for a new marker; the target's moves are written in each frame below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(
    () => () => {
      line.geometry.dispose()
      ;(line.material as THREE.Material).dispose()
    },
    [line],
  )
  const from = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    const object = getObject(id)
    if (!object) return
    object.getWorldPosition(from)
    const p = line.geometry.getAttribute('position') as THREE.BufferAttribute
    p.setXYZ(0, from.x, from.y, from.z)
    p.setXYZ(1, at[0], at[1], at[2])
    p.needsUpdate = true
  })
  return <primitive object={line} />
}
