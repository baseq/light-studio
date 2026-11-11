import { memo, useCallback, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { childrenOf } from '../core/scene/tree'
import type { SceneNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { registerObject } from './objectRegistry'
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
function useResolvedNode(id: string): SceneNode | undefined {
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

const NodeView = memo(function NodeView({ id }: { id: string }) {
  const node = useResolvedNode(id)
  const childIds = useChildIds(id)
  // Stable per id, so React does not unregister and re-register on every render.
  const register = useCallback((obj: THREE.Group | null) => (obj ? registerObject(id, obj) : undefined), [id])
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
    >
      {node.kind === 'prop' && <PropMesh node={node} />}
      {childIds.map((c) => (
        <NodeView key={c} id={c} />
      ))}
    </group>
  )
})

export function SceneNodes() {
  const rootIds = useChildIds(null)
  return (
    <>
      {rootIds.map((id) => (
        <NodeView key={id} id={id} />
      ))}
    </>
  )
}
