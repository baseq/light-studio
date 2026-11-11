import { memo, useCallback, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { childrenOf } from '../core/scene/tree'
import type { SceneNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import type { ThreeEvent } from '@react-three/fiber'
import { registerObject, SCENE_ROOT_ID } from './objectRegistry'
import { PropMesh } from './PropMesh'
import type * as THREE from 'three'

function useChildIds(parentId: string | null): string[] {
  return useDocumentStore(useShallow((s) => childrenOf(s.doc, parentId)))
}

/**
 * The node as seen in the active shot. The base node and its override are selected separately
 * (both keep their identity until edited) and merged in a memo, so the snapshot is stable.
 * An unknown active shot falls back to the base node.
 */
export function useResolvedNode(id: string): SceneNode | undefined {
  const shotId = useEditorStore((s) => s.activeShotId)
  const base = useDocumentStore((s) => (Object.hasOwn(s.doc.nodes, id) ? s.doc.nodes[id] : undefined))
  const override = useDocumentStore((s) => {
    if (shotId === null || !Object.hasOwn(s.doc.shots, shotId)) return undefined
    const overrides = s.doc.shots[shotId]?.overrides
    return overrides && Object.hasOwn(overrides, id) ? overrides[id] : undefined
  })
  return useMemo(() => {
    if (!base || !override) return base
    return {
      ...base,
      ...(override.transform !== undefined && { transform: override.transform }),
      ...(override.visible !== undefined && { visible: override.visible }),
    }
  }, [base, override])
}

/** A pointer that moved more than this many CSS pixels between down and up was an orbit, not a tap. */
const TAP_SLOP_PX = 4

function effectivelyVisible(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}

const NodeView = memo(function NodeView({ id }: { id: string }) {
  const node = useResolvedNode(id)
  const childIds = useChildIds(id)
  // Stable per id, so React does not unregister and re-register on every render.
  const register = useCallback((obj: THREE.Group | null) => (obj ? registerObject(id, obj) : undefined), [id])
  const onClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      // The nearest node under the pointer wins; hidden objects are still raycast by three.js.
      if (!effectivelyVisible(e.object)) return
      e.stopPropagation()
      if (e.delta > TAP_SLOP_PX) return
      useEditorStore.getState().select(id)
    },
    [id],
  )
  if (!node) return null
  const { position: p, rotation: q, scale: s } = node.transform
  return (
    <group
      ref={register}
      position={[p.x, p.y, p.z]}
      quaternion={[q.x, q.y, q.z, q.w]}
      scale={[s.x, s.y, s.z]}
      visible={node.visible}
      userData={{ nodeId: id }}
      onClick={onClick}
    >
      {node.kind === 'prop' && <PropMesh node={node} />}
      {childIds.map((c) => (
        <NodeView key={c} id={c} />
      ))}
    </group>
  )
})

const registerRoot = (obj: THREE.Group | null) => (obj ? registerObject(SCENE_ROOT_ID, obj) : undefined)

export function SceneNodes() {
  const rootIds = useChildIds(null)
  return (
    <group ref={registerRoot}>
      {rootIds.map((id) => (
        <NodeView key={id} id={id} />
      ))}
    </group>
  )
}
