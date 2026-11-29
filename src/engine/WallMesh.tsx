import { useEffect, useLayoutEffect, useRef } from 'react'
import type { Mesh } from 'three'
import { drawnWallBox, wallEndExtensions, wallLength } from '../core/scene/walls'
import type { WallNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { applyClay } from './clay'
import { requestFrame } from './frames'
import { invalidateShadows } from './ShadowFitter'

/**
 * A wall (M3 spec 7.8): a unit box, which its node's group places, turns and sizes (`wallTransform`: length x height x thickness, standing on
 * the floor). Matte paint in the wall's colour like a painted prop's (and clay grey in the editor view's Clay view, as a prop is); it casts
 * and receives shadows. It is a mesh of a registered node group, so picking, metering, the plan's render and the depth-of-field bound see it
 * as they see a prop. An end joined to another wall is drawn half a thickness longer (`wallEndExtensions`), so a corner closes with no notch.
 */
export function WallMesh({ node }: { node: WallNode }) {
  const clay = useEditorStore((s) => s.clay)
  const mesh = useRef<Mesh>(null)
  // Read as two numbers, so the wall re-renders only when a join comes or goes.
  const startExtension = useDocumentStore((s) => wallEndExtensions(s.doc, node).start)
  const endExtension = useDocumentStore((s) => wallEndExtensions(s.doc, node).end)
  const box = drawnWallBox(wallLength(node), { start: startExtension, end: endExtension })
  // Its shadows are drawn again when it comes and goes, and whenever it changes (the group's transform follows its ends).
  useEffect(() => {
    invalidateShadows()
    return () => invalidateShadows()
  }, [node.start.x, node.start.z, node.end.x, node.end.z, node.height, node.thickness, startExtension, endExtension])
  useLayoutEffect(() => {
    const m = mesh.current
    if (!m) return
    applyClay(m, clay)
    requestFrame()
    return () => applyClay(m, false)
  }, [clay])
  return (
    <mesh ref={mesh} position={[box.offsetX, 0, 0]} scale={[box.scaleX, 1, 1]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={node.color} roughness={0.6} metalness={0} />
    </mesh>
  )
}
