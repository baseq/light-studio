import * as THREE from 'three'
import { DEFAULT_FLOOR, type BounceInput, type BounceLight, type BounceSurface, type Diffuser, type Occluder } from '../core/light/bounce'
import { aabbOccluder, boardOccluder, boardSurfaces, boxOccluder, frameDiffuser, modelSurfaces, propOccluder, propSurfaces, wallSurfaces } from '../core/light/bounceSurfaces'
import { resolveNode } from '../core/scene/resolve'
import type { Transform, Vec3 } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { EDITOR_ONLY } from './editorOnly'
import { getObject } from './objectRegistry'
import { effectivelyVisible } from './scenePick'

/**
 * What the bounce pass (src/core/light/bounce.ts) is given: the scene's lights, surfaces and occluders as they are drawn now, read from the
 * registered objects' world matrices (so a drag in progress, which moves an object before it is committed, is seen), with each node's
 * settings as seen in the active shot. Hidden objects take no part (a hidden frame diffuses nothing). `floor`: whether the Lit ground is there to bounce off.
 */
export function gatherBounceInput(budget: number, floor: boolean): BounceInput {
  const doc = useDocumentStore.getState().doc
  const shot = activeShot()
  const lights: BounceLight[] = []
  const surfaces: BounceSurface[] = []
  const occluders: Occluder[] = []
  const frames: Diffuser[] = []
  const content = new THREE.Box3()
  for (const id of doc.nodeOrder) {
    const object = getObject(id)
    if (!object || !Object.hasOwn(doc.nodes, id) || !effectivelyVisible(object)) continue
    const node = resolveNode(doc, shot, id)
    const world = worldTransform(object)
    switch (node.kind) {
      case 'light':
        if (node.enabled) lights.push({ id, lightType: node.lightType, position: world.position, direction: worldDirection(object), xAxis: worldXAxis(object), intensity: node.intensity, colorKelvin: node.colorKelvin, gel: node.gel, coneDeg: node.coneDeg, penumbra: node.penumbra, width: node.width, height: node.height, modifier: node.modifier })
        break
      case 'prop':
        surfaces.push(...propSurfaces(node, world))
        if (node.castShadow) occluders.push(propOccluder(node, world))
        include(content, world.position)
        break
      case 'wall':
        surfaces.push(...wallSurfaces(node, world))
        occluders.push(boxOccluder(id, world.position, world.rotation, world.scale))
        include(content, world.position)
        break
      case 'model': {
        const box = meshBox(id, object)
        if (box.isEmpty()) break
        const b = { min: { x: box.min.x, y: box.min.y, z: box.min.z }, max: { x: box.max.x, y: box.max.y, z: box.max.z } }
        surfaces.push(...modelSurfaces(id, b))
        if (node.castShadow) occluders.push(aabbOccluder(id, b))
        content.union(box)
        break
      }
      case 'board': {
        surfaces.push(...boardSurfaces(node, world))
        const o = boardOccluder(node, world)
        if (o) occluders.push(o)
        include(content, world.position)
        break
      }
      case 'frame':
        frames.push(frameDiffuser(node, world))
        include(content, world.position)
        break
      case 'camera':
        break
    }
  }
  const box = content.isEmpty() ? null : { min: { x: content.min.x, y: content.min.y, z: content.min.z }, max: { x: content.max.x, y: content.max.y, z: content.max.z } }
  return {
    lights,
    surfaces,
    occluders,
    frames,
    floor: floor ? { reflectance: DEFAULT_FLOOR.reflectance, color: { ...DEFAULT_FLOOR.color }, bounds: doc.bounds, content: box } : null,
    bounce: doc.bounce,
    budget,
  }
}

const p = new THREE.Vector3()
const q = new THREE.Quaternion()
const s = new THREE.Vector3()
const d = new THREE.Vector3()

/** An object's transform in the world (its world matrix taken apart: exact without a shear, which only a turned parent of uneven scale gives). */
function worldTransform(object: THREE.Object3D): Transform {
  object.updateWorldMatrix(true, false)
  object.matrixWorld.decompose(p, q, s)
  return { position: { x: p.x, y: p.y, z: p.z }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w }, scale: { x: s.x, y: s.y, z: s.z } }
}

/** The unit world direction of the object's local +X (a lamp's width axis, before a soft box's roll). */
function worldXAxis(object: THREE.Object3D): Vec3 {
  d.set(1, 0, 0).transformDirection(object.matrixWorld)
  return { x: d.x, y: d.y, z: d.z }
}

/** The world direction an object looks along (its local -Z), unit. */
function worldDirection(object: THREE.Object3D): Vec3 {
  d.set(0, 0, -1).transformDirection(object.matrixWorld)
  return { x: d.x, y: d.y, z: d.z }
}

function include(box: THREE.Box3, v: Vec3): void {
  box.expandByPoint(p.set(v.x, v.y, v.z))
}

/** The world box of the meshes that draw node `id` (not the nodes nested in it, nor editor helpers). */
function meshBox(id: string, object: THREE.Object3D): THREE.Box3 {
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
