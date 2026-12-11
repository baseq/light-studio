import * as THREE from 'three'
import { faceAxes } from '../core/light/emitter'

const parentTurn = new THREE.Quaternion()
const parentAt = new THREE.Vector3()
const parentScale = new THREE.Vector3()
const shines = new THREE.Vector3()
const width = new THREE.Vector3()
const height = new THREE.Vector3()
const back = new THREE.Vector3()
const basis = new THREE.Matrix4()

/**
 * The frame of a soft box's face, in a lamp node: on the node's origin, shining along the node's -Z, turned about that axis so its local X
 * is the face's width axis as the meter takes it (`faceAxes`: the shining direction x world up, rolled by `rollRad`), whatever the node's own
 * turn about its axis. Its children (the area light, the shadow proxy, the body, the helper outline) are drawn in this frame, so the
 * picture and the meter agree for a rolled, non-square face. Turned in the renderer's per-frame `updateMatrixWorld` (as the sun is aimed,
 * sunLight.ts), so it follows a gizmo drag and costs nothing on an idle frame.
 */
export class FaceFrame extends THREE.Group {
  rollRad = 0

  override updateMatrixWorld(force?: boolean): void {
    this.turnToFace()
    super.updateMatrixWorld(force)
  }

  private turnToFace(): void {
    const parent = this.parent
    if (!parent) return
    parent.matrixWorld.decompose(parentAt, parentTurn, parentScale)
    shines.set(0, 0, -1).applyQuaternion(parentTurn)
    const [ax, ay] = faceAxes({ x: shines.x, y: shines.y, z: shines.z }, this.rollRad)
    width.set(ax.x, ax.y, ax.z)
    // Local +Y is -height (faceAxes' height axis is direction x width, and local +Z points back, against the direction).
    height.set(-ay.x, -ay.y, -ay.z)
    back.copy(shines).negate()
    basis.makeBasis(width, height, back)
    this.quaternion.setFromRotationMatrix(basis).premultiply(parentTurn.invert())
    this.position.set(0, 0, 0)
  }
}
