import * as THREE from 'three'

const DOWN = new THREE.Vector3(0, -1, 0)
const at = new THREE.Vector3()

/**
 * A sun or moon shines from where it is placed toward the centre of the grid (the world origin); one placed exactly at the origin shines
 * straight down. Its target is not a child of the node: `aim` sets it from the light's world position. The renderer's per-frame
 * `updateMatrixWorld` aims it (every rendered frame, including during a gizmo drag, never on an idle one), and so does the shadow fitter,
 * which runs before that update and must not read last frame's target.
 */
export class SunLight extends THREE.DirectionalLight {
  /** Brings the light's world matrix up to date, then puts the target at the origin, or 1 m below the light when the light is there. */
  aim(): void {
    this.updateWorldMatrix(true, false)
    this.aimFromWorldMatrix()
  }

  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force)
    this.aimFromWorldMatrix()
  }

  private aimFromWorldMatrix(): void {
    at.setFromMatrixPosition(this.matrixWorld)
    if (at.lengthSq() < 1e-12) this.target.position.copy(at).add(DOWN)
    else this.target.position.set(0, 0, 0)
    this.target.updateMatrixWorld()
  }
}
