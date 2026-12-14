import * as THREE from 'three'
import type { Stage } from '../store/editorStore'

/**
 * A camera's editor helper (src/engine/CameraObject.tsx): its shape, and the rule that keeps it out of the editor view while the editor
 * camera is inside it.
 */

/** The camera body, in the node's local space (the lens looks along -Z): a box with a lens barrel in front of it (metres). */
export const BODY_SIZE: [number, number, number] = [0.21, 0.27, 0.45]
export const BODY_CENTRE_Z = 0.08
export const LENS_RADIUS = 0.085
export const LENS_LENGTH = 0.18
/** The tappable volume is the body and lens barrel's own bounds plus this margin on every side (metres). */
const PICK_MARGIN = 0.05
const LENS_FRONT_Z = BODY_CENTRE_Z - BODY_SIZE[2] / 2 - LENS_LENGTH
const BODY_BACK_Z = BODY_CENTRE_Z + BODY_SIZE[2] / 2
export const PICK_SIZE: [number, number, number] = [BODY_SIZE[0] + 2 * PICK_MARGIN, BODY_SIZE[1] + 2 * PICK_MARGIN, BODY_BACK_Z - LENS_FRONT_Z + 2 * PICK_MARGIN]
export const PICK_CENTRE_Z = (BODY_BACK_Z + LENS_FRONT_Z) / 2

/** The name of a camera helper's field-of-view outline (its frustum and focus plane). */
export const CAMERA_OUTLINE = 'camera-outline'

/**
 * Whether a camera's field-of-view outline is drawn (camera-outlines design, UX review p2): in the Camera stage every camera's, where shots
 * are framed; in Set the selected camera's; in Light the selected and the active camera's (lighting is done to the shot: a stand is kept out
 * of it). Its body and lens are always drawn.
 */
export const cameraOutlineShown = (stage: Stage, selected: boolean, active: boolean): boolean => stage === 'camera' || selected || (stage === 'light' && active)

/** The pick volume as a centre on the local Z axis and half-sizes. */
export const CAMERA_PICK_BOX = { centreZ: PICK_CENTRE_Z, halfSize: { x: PICK_SIZE[0] / 2, y: PICK_SIZE[1] / 2, z: PICK_SIZE[2] / 2 } } as const

/**
 * How far beyond the pick volume the editor camera still counts as inside a camera's helper (metres, measured along each local axis).
 *
 * Why 0.3 m: the editor camera has a 50° vertical field and a 5 cm near plane. Inside the pick volume it looks out from within the body and
 * the lens barrel fills most of the view (50 to 64% measured after Set from view). Just outside it the body is still at arm's length from the
 * eye: at 0.35 m behind it (0.3 m beyond the pick volume, whose own margin is 5 cm) the body alone takes about a third of a landscape editor
 * view, and closer it quickly fills the view; from 0.3 m on it is an object one can look at. 0.3 m is also more than one dolly step (5% of
 * the orbit distance) at orbit distances up to 6 m, so a small pinch or wheel turn after Set from view does not bring the body back over the
 * whole view. A larger margin would hide a camera the user deliberately looks at from close by.
 */
export const HELPER_HIDE_MARGIN_M = 0.3

type Vec3Like = { readonly x: number; readonly y: number; readonly z: number }

/**
 * Whether a point given in a camera helper's local space (`local`) lies inside its pick volume grown by `marginM` metres on every side.
 * `scale` is the helper's world scale along its local axes, so the margin stays in metres when the node is scaled. Pure; inclusive.
 */
export function insideCameraHelper(local: Vec3Like, scale: Vec3Like, marginM: number = HELPER_HIDE_MARGIN_M): boolean {
  if (!(scale.x > 0 && scale.y > 0 && scale.z > 0)) return false
  const h = CAMERA_PICK_BOX.halfSize
  return (
    Math.abs(local.x) <= h.x + marginM / scale.x &&
    Math.abs(local.y) <= h.y + marginM / scale.y &&
    Math.abs(local.z - CAMERA_PICK_BOX.centreZ) <= h.z + marginM / scale.z
  )
}

/** The mounted camera helpers (each CameraObject's root group), and those of them this rule has hidden. */
const helpers = new Set<THREE.Object3D>()
const hiddenByRule = new WeakSet<THREE.Object3D>()

/** Registers a camera helper's root group (its local space is the camera node's). Returns the unregister function. */
export function registerCameraHelper(helper: THREE.Object3D): () => void {
  helpers.add(helper)
  return () => {
    helpers.delete(helper)
    if (hiddenByRule.has(helper)) {
      hiddenByRule.delete(helper)
      helper.visible = true
    }
  }
}

const inverse = new THREE.Matrix4()
const local = new THREE.Vector3()
const scale = new THREE.Vector3()

/**
 * Hides every camera helper the editor camera's world position `eye` is inside (pick volume plus HELPER_HIDE_MARGIN_M), and shows again
 * those this rule hid that it has left. Called by the editor view's render, once per drawn frame, before the scene is drawn: it is therefore
 * recomputed whenever the editor camera moves (an orbit, its damping) or a camera node moves (both draw a frame), and it never asks for a
 * frame or runs while idle. The decision stays until the next frame, so what a tap can hit is what was drawn: a hidden helper is not
 * tappable in the editor view (taps skip invisible objects) but stays selectable in the hierarchy. The camera view never shows helpers.
 * Returns how many helpers are hidden. No allocation.
 */
export function hideCameraHelpersAround(eye: THREE.Vector3): number {
  let hidden = 0
  for (const helper of helpers) {
    const mine = hiddenByRule.has(helper)
    // Hidden by someone else (not this rule): left alone.
    if (!helper.visible && !mine) continue
    helper.updateWorldMatrix(true, false)
    local.copy(eye).applyMatrix4(inverse.copy(helper.matrixWorld).invert())
    scale.setFromMatrixScale(helper.matrixWorld)
    const inside = insideCameraHelper(local, scale)
    if (inside) {
      helper.visible = false
      hiddenByRule.add(helper)
      hidden++
    } else if (mine) {
      helper.visible = true
      hiddenByRule.delete(helper)
    }
  }
  return hidden
}
