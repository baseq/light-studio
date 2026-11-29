import type * as THREE from 'three'
import { cameraEv100, cameraExposureScale, shutterSeconds } from '../../core/optics/exposure'
import type { CameraNode } from '../../core/schema/types'
import { getObject } from '../objectRegistry'
import { applyLens, createCineCamera, placeAt } from './cineCamera'

/**
 * The camera the camera view shows (the active camera in the classic layout; on the stage screen the camera chosen for the view, see
 * viewCamera.ts) as the camera view sees it. `node` is resolved for the active shot (set by the view renderer's component when the
 * document, the selection, the active camera or the shot changes); its world transform comes from its registered object, so parents are
 * included. Every camera view is drawn with one camera object, made once, set to each camera in turn.
 */
let node: CameraNode | null = null
let cine: THREE.PerspectiveCamera | null = null
/** The cameras of the camera grid, in order (resolved for the active shot); empty outside the stage screen. */
let gridNodes: readonly CameraNode[] = []

export function setGridCameraNodes(next: readonly CameraNode[]): void {
  gridNodes = next
}

/** The cameras a camera grid would show, in order (see `showsCameraGrid` for when it does). */
export function gridCameraNodes(): readonly CameraNode[] {
  return gridNodes
}

export function setActiveCameraNode(next: CameraNode | null): void {
  node = next
}

/** The camera node the camera view shows, resolved for the active shot, or null when there is none. */
export function activeCameraNode(): CameraNode | null {
  return node
}

/**
 * The camera the camera view is rendered with, set to the active camera's lens and placed where it is in the world now; null when there is
 * no active camera or its object is not in the scene yet. Every read of the camera view (the render, metering, the browser tests' hooks)
 * goes through this, so they cannot disagree.
 */
export function prepareCineCamera(): THREE.PerspectiveCamera | null {
  return node ? prepareCineCameraFor(node) : null
}

/**
 * The same camera set to `camera`'s lens and placed where its object is (a camera resolved for the active shot, active or not: a camera's
 * Auto meters what that camera sees); null when its object is not in the scene. The next `prepareCineCamera` sets it back.
 */
export function prepareCineCameraFor(camera: CameraNode): THREE.PerspectiveCamera | null {
  const object = getObject(camera.id)
  if (!object) return null
  cine ??= createCineCamera()
  applyLens(cine, camera)
  placeAt(cine, object)
  return cine
}

/** The camera view's exposure multiplier: 1 / (0.694 * 2^EV100) of the shown camera's settings, not clamped to the viewer's range; 1 without a camera. */
export function activeCameraExposure(): number {
  return node ? cameraExposureOf(node) : 1
}

/** A camera's exposure multiplier: 1 / (0.694 * 2^EV100) of its settings, not clamped to the viewer's range. */
export function cameraExposureOf(camera: CameraNode): number {
  return cameraExposureScale(cameraEv100(camera.fNumber, shutterSeconds(camera.shutterAngle, camera.frameRate), camera.iso, camera.ndStops))
}
