import * as THREE from 'three'
import { SunLight } from './sunLight'

/** Depth bias and normal bias of every shadow-casting light: enough to keep the lit ground free of acne without detaching shadows. */
export const SHADOW_BIAS = -0.0005
export const SHADOW_NORMAL_BIAS = 0.02

/** What a shadow camera is fitted to when nothing casts a shadow: 10 m around the origin. */
const DEFAULT_HALF_EXTENT = 5
/** Margin on the depth range (total, split over both ends) and on each side of a directional camera's width and height. */
const DEPTH_MARGIN = 0.05
const SIDE_MARGIN = 0.02
/** Shadows of tall objects at a low sun can land far away; the floor is only followed this far (metres). */
const MAX_FLOOR_REACH = 100
const SPOT_NEAR_MIN = 0.05
/** Bounds whose top is this close below a spot or point light count as reaching its height (metres). */
const LEVEL_EPSILON = 1e-6
/** A point light's six cube faces look every way, so no box depth applies to all of them. */
const POINT_NEAR = 0.1
const POINT_MAX_FACE = 1024
const FLOOR_Y = 0

function usable(bounds: THREE.Box3): THREE.Box3 {
  if (!bounds.isEmpty()) return bounds
  const h = DEFAULT_HALF_EXTENT
  return new THREE.Box3(new THREE.Vector3(-h, -h, -h), new THREE.Vector3(h, h, h))
}

function cornersOf(box: THREE.Box3): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) out.push(new THREE.Vector3(x, y, z))
  return out
}

const worldPosition = (o: THREE.Object3D): THREE.Vector3 => {
  o.updateWorldMatrix(true, false)
  return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)
}

/**
 * Orients the directional light's shadow camera the way three.js does at render time (at the light, looking at its target),
 * and fits it to `bounds`: its width and height enclose the box as seen along the light's direction, and `near` and `far` cover the
 * box along that direction plus a 5% margin. Depth also covers the floor (y = 0) where the box's shadow falls, or a shadow cast on the
 * ground would lie beyond `far` and be lost. An empty box leaves a 10 m box around the origin.
 */
export function fitDirectionalShadow(light: THREE.DirectionalLight, bounds: THREE.Box3): void {
  const box = usable(bounds)
  const camera = light.shadow.camera
  // A sun's target follows its position; this runs before the frame's render would update it.
  if (light instanceof SunLight) light.aim()
  const position = worldPosition(light)
  const target = worldPosition(light.target)
  if (position.distanceToSquared(target) < 1e-12) target.copy(position).add(new THREE.Vector3(0, -1, 0))
  camera.position.copy(position)
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const direction = target.clone().sub(position).normalize()

  const corners = cornersOf(box)
  const depthPoints = [...corners]
  if (direction.y < -1e-3) {
    for (const c of corners) {
      if (c.y <= FLOOR_Y) continue
      const reach = Math.min(MAX_FLOOR_REACH, (c.y - FLOOR_Y) / -direction.y)
      depthPoints.push(c.clone().addScaledVector(direction, reach))
    }
  }

  const min = new THREE.Vector3(Infinity, Infinity, Infinity)
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
  for (const c of corners) {
    const v = c.clone().applyMatrix4(camera.matrixWorldInverse)
    min.x = Math.min(min.x, v.x)
    max.x = Math.max(max.x, v.x)
    min.y = Math.min(min.y, v.y)
    max.y = Math.max(max.y, v.y)
  }
  let nearest = Infinity
  let farthest = -Infinity
  for (const p of depthPoints) {
    const depth = -p.clone().applyMatrix4(camera.matrixWorldInverse).z
    nearest = Math.min(nearest, depth)
    farthest = Math.max(farthest, depth)
  }
  const side = (lo: number, hi: number): [number, number] => {
    const pad = Math.max((hi - lo) * SIDE_MARGIN, 0.01)
    return [lo - pad, hi + pad]
  }
  const pad = Math.max((farthest - nearest) * (DEPTH_MARGIN / 2), 0.01)
  ;[camera.left, camera.right] = side(min.x, max.x)
  ;[camera.bottom, camera.top] = side(min.y, max.y)
  camera.near = nearest - pad
  camera.far = farthest + pad
  camera.updateProjectionMatrix()
}

/** Size of the shadow map per face for a point light: half the selected size, at most 1024, since a cube map is six faces plus a depth cube. */
export function pointShadowMapSize(selected: number): number {
  return Math.min(POINT_MAX_FACE, selected / 2)
}

/**
 * The userData key of a spot's least shadow near plane (metres from the light): what is nearer casts no shadow. A soft box's proxy spot set
 * back at its beam's apex (softboxProxy.ts) starts its shadow camera at the face, so nothing behind the face shadows the subject.
 */
export const SHADOW_NEAR_MIN = 'shadowNearMin'

/** Sets a spot's least shadow near plane (`SHADOW_NEAR_MIN`; 0: none), used from the shadow fitter's next fit. */
export function setShadowNearMin(light: THREE.SpotLight, nearM: number): void {
  light.userData[SHADOW_NEAR_MIN] = nearM
}

/**
 * Fits the spot's shadow camera depth to `bounds`: `near` is the smallest depth of a box corner along the light's axis (at least 0.05 m,
 * and at least the spot's `SHADOW_NEAR_MIN`; the camera clips on depth, not distance) and `far`
 * the distance to the farthest corner, or to where the ray through a corner meets the floor, plus 5%; when the bounds reach the light's height
 * with part of them below it, the floor shadow of that part can land anywhere, so `far` is the farthest the floor is followed (100 m), plus 5%. The field of view is the cone's,
 * which three.js keeps in step with the light. A point light's six cube faces share one near (a fixed 0.1 m) and far. An empty box leaves a 10 m box around the origin.
 */
export function fitSpotShadow(light: THREE.SpotLight | THREE.PointLight, bounds: THREE.Box3): void {
  const box = usable(bounds)
  const camera = light.shadow.camera
  const position = worldPosition(light)
  let far = 0
  for (const c of cornersOf(box)) {
    far = Math.max(far, c.distanceTo(position))
    // A shadow on the floor lies beyond the object on the ray from the light through it.
    if (position.y > FLOOR_Y && c.y < position.y && c.y > FLOOR_Y) {
      const reach = Math.min(MAX_FLOOR_REACH, (c.distanceTo(position) * (position.y - FLOOR_Y)) / (position.y - c.y))
      far = Math.max(far, reach)
    }
  }
  // A part of the bounds just below the light's height shadows the floor arbitrarily far away: when the bounds reach the light's height
  // and something lies below it, the floor is followed as far as it is followed at all.
  if (position.y > FLOOR_Y && box.min.y < position.y && box.max.y >= position.y - LEVEL_EPSILON) far = Math.max(far, MAX_FLOOR_REACH)
  let near = POINT_NEAR
  if (!(light as THREE.PointLight).isPointLight) {
    const axis = worldPosition((light as THREE.SpotLight).target).sub(position)
    if (axis.lengthSq() < 1e-12) axis.set(0, -1, 0)
    axis.normalize()
    near = Math.max(SPOT_NEAR_MIN, Math.min(...cornersOf(box).map((c) => c.clone().sub(position).dot(axis))) * (1 - DEPTH_MARGIN))
    const least = Number(light.userData[SHADOW_NEAR_MIN])
    if (least > near) near = least
  }
  camera.near = near
  camera.far = Math.max(far * (1 + DEPTH_MARGIN), near + 0.01)
  camera.updateProjectionMatrix()
}
