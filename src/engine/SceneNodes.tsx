import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { resolveNode } from '../core/scene/resolve'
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

function useResolvedNode(id: string): SceneNode | undefined {
  const shotId = useEditorStore((s) => s.activeShotId)
  // Resolved nodes keep their identity while unchanged, so only the edited node re-renders.
  return useDocumentStore((s) => (Object.hasOwn(s.doc.nodes, id) && (shotId === null || Object.hasOwn(s.doc.shots, shotId)) ? resolveNode(s.doc, shotId, id) : undefined))
}

const NodeView = memo(function NodeView({ id }: { id: string }) {
  const node = useResolvedNode(id)
  const childIds = useChildIds(id)
  if (!node) return null
  const { position: p, rotation: q, scale: s } = node.transform
  return (
    <group
      ref={(obj: THREE.Group | null) => (obj ? registerObject(id, obj) : undefined)}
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
