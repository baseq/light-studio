import type * as THREE from 'three'
import type { OrbitControls } from 'three-stdlib'

/** Where an orbit's camera is and what it orbits around. */
export type OrbitPose = { position: THREE.Vector3; target: THREE.Vector3; zoom: number }

export function orbitPose(controls: OrbitControls): OrbitPose {
  return { position: controls.object.position.clone(), target: controls.target.clone(), zoom: controls.object.zoom }
}

/**
 * Puts the orbit's camera back at `pose`, with nothing left of what it was given since (a held finger's wobble, and the damping that would
 * have carried it on): one undamped update spends and clears the rotation, pan and dolly still owed, then the pose is written back and
 * applied by another update (which dispatches 'change', so the view is drawn again).
 */
export function restoreOrbitPose(controls: OrbitControls, pose: OrbitPose): void {
  const damping = controls.enableDamping
  controls.enableDamping = false
  controls.update()
  controls.enableDamping = damping
  const camera = controls.object
  camera.position.copy(pose.position)
  controls.target.copy(pose.target)
  if (camera.zoom !== pose.zoom) {
    camera.zoom = pose.zoom
    ;(camera as THREE.PerspectiveCamera | THREE.OrthographicCamera).updateProjectionMatrix()
  }
  // Through the orbit's own update, which also tells its listeners (a frame is asked for) and leaves nothing owed.
  controls.update()
}
