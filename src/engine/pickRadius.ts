import * as THREE from 'three'

/** Half a finger-sized target on screen (CSS px): a 44 px target, as the plan's symbols have (hit-areas design, rule 1). */
export const PICK_TARGET_HALF_PX = 22
/** A light's tap sphere is never larger than this (metres): its size from far off, as it always was. */
export const LIGHT_PICK_MAX_M = 0.25
/** Nor smaller than the light's visible body (metres): what is drawn can always be tapped. */
export const LIGHT_PICK_MIN_M = 0.075

const toPoint = new THREE.Vector3()
const forward = new THREE.Vector3()

/**
 * The radius (metres) of a light's tap sphere at `centre`, seen by `camera` in a view `viewHeightPx` CSS px tall: what is 22 px on screen
 * there, held between the body and 0.25 m. Without a view size (null or 0): 0.25 m.
 */
export function pickRadiusM(camera: THREE.Camera, centre: THREE.Vector3, viewHeightPx: number | null): number {
  if (!viewHeightPx || viewHeightPx <= 0) return LIGHT_PICK_MAX_M
  let metresPerPx: number
  if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const c = camera as THREE.OrthographicCamera
    metresPerPx = (c.top - c.bottom) / c.zoom / viewHeightPx
  } else {
    const c = camera as THREE.PerspectiveCamera
    camera.getWorldDirection(forward)
    const depth = toPoint.copy(centre).sub(camera.getWorldPosition(new THREE.Vector3())).dot(forward)
    if (!(depth > 0)) return LIGHT_PICK_MIN_M
    metresPerPx = (2 * depth * Math.tan(THREE.MathUtils.degToRad(c.fov) / 2)) / c.zoom / viewHeightPx
  }
  const r = PICK_TARGET_HALF_PX * metresPerPx
  return Number.isFinite(r) ? Math.min(LIGHT_PICK_MAX_M, Math.max(LIGHT_PICK_MIN_M, r)) : LIGHT_PICK_MAX_M
}

const centre = new THREE.Vector3()
const sphere = new THREE.Sphere()
const hit = new THREE.Vector3()

/**
 * A raycast for a light's invisible tap mesh: a sphere about the mesh's world origin with `pickRadiusM`'s radius in the view the ray came
 * from (`viewHeightPx()`: its height in CSS px, or null when unknown), instead of the mesh's own geometry.
 */
export function cappedPickRaycast(viewHeightPx: () => number | null) {
  return function raycast(this: THREE.Mesh, raycaster: THREE.Raycaster, intersects: THREE.Intersection[]): void {
    this.getWorldPosition(centre)
    sphere.set(centre, raycaster.camera ? pickRadiusM(raycaster.camera, centre, viewHeightPx()) : LIGHT_PICK_MAX_M)
    if (!raycaster.ray.intersectSphere(sphere, hit)) return
    const distance = raycaster.ray.origin.distanceTo(hit)
    if (distance < raycaster.near || distance > raycaster.far) return
    intersects.push({ distance, point: hit.clone(), object: this })
  }
}
