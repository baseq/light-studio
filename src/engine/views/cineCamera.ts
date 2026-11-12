import * as THREE from 'three'
import { verticalFovDeg } from '../../core/optics/lens'
import type { Rect } from '../../core/view/viewRects'

/**
 * Near and far planes of the camera view, in metres. Near 5 cm: a real lens sees nothing closer than its minimum focus (at least 1.2 times
 * the focal length, 2 cm at 18 mm), and the editor view uses the same near plane; far 500 m like the editor view (the ground is 1 km wide).
 */
export const CAMERA_NEAR = 0.05
export const CAMERA_FAR = 500

/**
 * Scene lights and the Lit ground are on this layer only. A Lit view's camera enables it (the camera view always, the editor view in Lit);
 * the editor view in Layout does not, so it is lit by the work light alone while the camera view beside it is Lit.
 */
export const LIT_LAYER = 1

/** What the camera view needs of a camera node: its sensor (mm) and focal length (mm). */
export type Lens = { sensorWidth: number; sensorHeight: number; focalLength: number }

/**
 * Makes `camera` the lens's camera: vertical field of view of the full sensor gate, `2 * atan(sensorHeight / (2 * f))`, aspect the sensor's
 * (width / height), so the horizontal field of view is `2 * atan(sensorWidth / (2 * f))` whatever the rectangle it is drawn in. Updates the
 * projection only when something changed.
 */
export function applyLens(camera: THREE.PerspectiveCamera, lens: Lens): void {
  const fov = verticalFovDeg(lens.sensorHeight, lens.focalLength)
  const aspect = lens.sensorWidth / lens.sensorHeight
  if (camera.fov === fov && camera.aspect === aspect && camera.near === CAMERA_NEAR && camera.far === CAMERA_FAR) return
  camera.fov = fov
  camera.aspect = aspect
  camera.near = CAMERA_NEAR
  camera.far = CAMERA_FAR
  camera.updateProjectionMatrix()
}

const position = new THREE.Vector3()
const rotation = new THREE.Quaternion()
const scale = new THREE.Vector3()

/**
 * Puts `camera` where the camera node's object is in the world (the registered object is already resolved for the active shot and sits
 * under its parents), looking along its -Z. A scale on the node or its parents does not change what a lens sees: only position and rotation
 * are taken.
 */
export function placeAt(camera: THREE.PerspectiveCamera, object: THREE.Object3D): void {
  object.updateWorldMatrix(true, false)
  object.matrixWorld.decompose(position, rotation, scale)
  camera.position.copy(position)
  camera.quaternion.copy(rotation)
  camera.updateMatrixWorld(true)
}

/** The camera that renders the camera view: on the default and the Lit layers. */
export function createCineCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(50, 1.5, CAMERA_NEAR, CAMERA_FAR)
  camera.layers.enable(LIT_LAYER)
  return camera
}

/** Gives the editor camera its rectangle's aspect (it is set by the view renderer, not by react-three-fiber). */
export function fitEditorCamera(camera: THREE.PerspectiveCamera, rect: Rect): void {
  if (rect.width <= 0 || rect.height <= 0) return
  const aspect = rect.width / rect.height
  if (camera.aspect === aspect) return
  camera.aspect = aspect
  camera.updateProjectionMatrix()
}

/** The editor camera's aspect is set by the view renderer (its rectangle's), so react-three-fiber must leave it alone on a resize. */
export function takeAspectFromRenderer(camera: THREE.Camera): void {
  ;(camera as THREE.Camera & { manual?: boolean }).manual = true
}

/** The editor view sees scene lights and the Lit ground in Lit view only. */
export function showLitLayer(camera: THREE.Camera, on: boolean): void {
  if (on) camera.layers.enable(LIT_LAYER)
  else camera.layers.disable(LIT_LAYER)
}
