import { Html } from '@react-three/drei'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { clone as cloneWithSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { ModelNode } from '../core/schema/types'
import { useAssetCache } from './assets/AssetCacheProvider'
import { disposeInstanceResources } from './assets/assetCache'
import { setModelStatus } from './assets/modelStatus'
import { useModel } from './assets/useModel'
import { invalidateShadows } from './ShadowFitter'

function applyShadows(root: THREE.Object3D, cast: boolean, receive: boolean) {
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = cast
      o.receiveShadow = receive
    }
  })
}

/** A 1 m wireframe box: where a model is while it loads, and where it would be if its file is gone. */
function Placeholder({ colour, label }: { colour: string; label?: string }) {
  return (
    <mesh>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color={colour} wireframe />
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
  // dispose={null}: the geometries and materials are the cache's, which frees them when its last reference goes.
  return <primitive object={instance} dispose={null} />
}

export function ModelMesh({ node }: { node: ModelNode }) {
  const cache = useAssetCache()
  const model = useModel(cache, node.assetId)
  useEffect(() => {
    if (model.status === 'ready') setModelStatus(node.id, { state: 'ready', size: { x: model.template.size.x, y: model.template.size.y, z: model.template.size.z } })
    else setModelStatus(node.id, { state: model.status === 'error' ? 'missing' : 'loading' })
  }, [node.id, model])
  useEffect(() => () => setModelStatus(node.id, null), [node.id])
  if (model.status === 'ready') return <Instance template={model.template.scene} cast={node.castShadow} receive={node.receiveShadow} />
  return model.status === 'error' ? <Placeholder colour="#ff3b30" label={node.name} /> : <Placeholder colour="#9aa4b2" />
}
