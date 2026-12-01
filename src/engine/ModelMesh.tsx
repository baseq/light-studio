import { Html } from '@react-three/drei'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import { clone as cloneWithSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { ModelNode } from '../core/schema/types'
import { useAssetCache } from './assets/AssetCacheProvider'
import { disposeInstanceResources } from './assets/assetCache'
import { setModelStatus } from './assets/modelStatus'
import { useModel } from './assets/useModel'
import { useEditorStore } from '../store/editorStore'
import { applyClay } from './clay'
import { requestFrame } from './frames'
import { EDITOR_ONLY } from './metering'
import { invalidateShadows } from './ShadowFitter'

function applyShadows(root: THREE.Object3D, cast: boolean, receive: boolean) {
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = cast
      o.receiveShadow = receive
    }
  })
}

/**
 * A 1 m wireframe box: where a model is while it loads, and where it would be if its file is gone. It is an editor marker, like a light's helper:
 * drawn at its own colour whatever the exposure (not tone-mapped), and left out of metering and of the shadow bounds. It can still be tapped.
 */
function Placeholder({ colour, label }: { colour: string; label?: string }) {
  return (
    <mesh userData={{ [EDITOR_ONLY]: true }}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color={colour} wireframe toneMapped={false} />
      {label && (
        <Html center position={[0, 0.7, 0]} style={{ pointerEvents: 'none', color: colour, fontSize: 12, whiteSpace: 'nowrap' }}>
          {label}
        </Html>
      )}
    </mesh>
  )
}

function Instance({ template, cast, receive }: { template: THREE.Object3D; cast: boolean; receive: boolean }) {
  // Shares the template's geometries and materials; skinned meshes get their own skeleton.
  const instance = useMemo(() => cloneWithSkeleton(template), [template])
  useEffect(() => {
    applyShadows(instance, cast, receive)
    invalidateShadows()
    return () => invalidateShadows()
  }, [instance, cast, receive])
  useEffect(() => () => disposeInstanceResources(instance), [instance])
  // Clay swaps the materials on this clone's own meshes; the template's (shared) materials are never touched. The swap is
  // imperative, so a frame is asked for. Mounting with clay on, and a new instance after the asset changes, run this too.
  const clay = useEditorStore((s) => s.clay)
  useLayoutEffect(() => {
    applyClay(instance, clay)
    requestFrame()
    return () => applyClay(instance, false)
  }, [instance, clay])
  // dispose={null}: the geometries and materials are the cache's, which frees them when its last reference goes.
  return <primitive object={instance} dispose={null} />
}

export function ModelMesh({ node }: { node: ModelNode }) {
  const cache = useAssetCache()
  const model = useModel(cache, node.assetId)
  useEffect(() => {
    if (model.status === 'ready') setModelStatus(node.id, { state: 'ready', size: { x: model.template.size.x, y: model.template.size.y, z: model.template.size.z }, box: model.template.box })
    else setModelStatus(node.id, { state: model.status === 'error' ? 'missing' : 'loading' })
  }, [node.id, model])
  useEffect(() => () => setModelStatus(node.id, null), [node.id])
  if (model.status === 'ready') return <Instance template={model.template.scene} cast={node.castShadow} receive={node.receiveShadow} />
  return model.status === 'error' ? <Placeholder colour="#ff3b30" label={node.name} /> : <Placeholder colour="#9aa4b2" />
}
