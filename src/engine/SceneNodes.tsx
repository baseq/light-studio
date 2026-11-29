import { memo, useCallback } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { childrenOf } from '../core/scene/tree'
import { transformOf } from '../core/scene/walls'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { useResolvedNode } from '../store/resolvedNode'
import type { ThreeEvent } from '@react-three/fiber'
import { registerObject, SCENE_ROOT_ID } from './objectRegistry'
import { BoardMesh } from './BoardMesh'
import { CameraObject } from './CameraObject'
import { FrameMesh } from './FrameMesh'
import { LightObject } from './LightObject'
import { ModelMesh } from './ModelMesh'
import { PropMesh } from './PropMesh'
import { WallMesh } from './WallMesh'
import { effectivelyVisible } from './scenePick'
import { claimTap, isTap } from './tap'
import type * as THREE from 'three'

function useChildIds(parentId: string | null): string[] {
  return useDocumentStore(useShallow((s) => childrenOf(s.doc, parentId)))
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
      claimTap()
      if (!isTap()) return
      useEditorStore.getState().select(id)
    },
    [id],
  )
  if (!node) return null
  // A wall's transform is derived from its ends, height and thickness (it stands on the floor, at the top level).
  const { position: p, rotation: q, scale: s } = transformOf(node)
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
      {node.kind === 'model' && <ModelMesh node={node} />}
      {node.kind === 'light' && <LightObject node={node} />}
      {node.kind === 'camera' && <CameraObject node={node} />}
      {node.kind === 'wall' && <WallMesh node={node} />}
      {node.kind === 'board' && <BoardMesh node={node} />}
      {node.kind === 'frame' && <FrameMesh node={node} />}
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
