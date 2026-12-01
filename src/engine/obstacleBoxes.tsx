import { useEffect } from 'react'
import * as THREE from 'three'
import type { Box } from '../core/scene/placement'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_ONLY } from './metering'
import { getObject } from './objectRegistry'

/** An obstacle's world box, what kind of node it is (a light is not aimed at a wall: see `defaultTarget`) and which node it is. */
export type ObstacleBox = Box & { kind: 'prop' | 'model' | 'wall'; id?: string }

let provider: (() => ObstacleBox[]) | null = null

/**
 * The world boxes of the visible prop, model and wall nodes as they are drawn now (shot overrides and gizmo moves included), or null when
 * there is no canvas. Light helpers and editor-only objects are left out. For `ui/`, which places new objects clear of them and cannot reach
 * the scene.
 */
export function getObstacleBoxes(): ObstacleBox[] | null {
  return provider ? provider() : null
}

function visibleUpward(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false
  return true
}

/** The world box of the meshes that draw node `id`: its own subtree, without other nodes nested in it (they count on their own). */
function nodeBox(id: string, object: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3()
  const part = new THREE.Box3()
  object.updateWorldMatrix(true, true)
  const visit = (o: THREE.Object3D) => {
    if (!o.visible || o.userData[EDITOR_ONLY] === true) return
    if (o !== object && typeof o.userData.nodeId === 'string' && o.userData.nodeId !== id) return
    const mesh = o as THREE.Mesh
    if (mesh.isMesh && mesh.geometry) {
      if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox()
      if (mesh.geometry.boundingBox) box.union(part.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld))
    }
    for (const c of o.children) visit(c)
  }
  visit(object)
  return box
}

/** Inside the canvas: registers `getObstacleBoxes`. */
export function ObstacleBoxesRegistrar() {
  useEffect(() => {
    provider = () => {
      const boxes: ObstacleBox[] = []
      for (const [id, node] of Object.entries(useDocumentStore.getState().doc.nodes)) {
        if (node.kind !== 'prop' && node.kind !== 'model' && node.kind !== 'wall') continue
        const object = getObject(id)
        if (!object || !visibleUpward(object)) continue
        const b = nodeBox(id, object)
        if (!b.isEmpty()) boxes.push({ id, kind: node.kind, min: { x: b.min.x, y: b.min.y, z: b.min.z }, max: { x: b.max.x, y: b.max.y, z: b.max.z } })
      }
      return boxes
    }
    return () => {
      provider = null
    }
  }, [])
  return null
}
