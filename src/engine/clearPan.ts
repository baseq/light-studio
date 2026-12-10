import * as THREE from 'three'

/**
 * How far inside the free area (CSS px) a selected object's centre must be to need no pan: the smallest gizmo's reach and a little
 * (portrait-sheet design, UX review m8).
 */
export const CLEAR_MARGIN_PX = 48

type Rect = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }

/**
 * The page shift (CSS px, from where the centre is drawn to where it should be: positive dx left, positive dy up) that brings `centre` to
 * the middle of `free`, or null when it lies inside `free` shrunk by CLEAR_MARGIN_PX, `free` is too small for that, or the centre is not a
 * number.
 */
export function clearShiftPx(centre: Point, free: Rect): { dx: number; dy: number } | null {
  if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return null
  const m = CLEAR_MARGIN_PX
  // Too small to hold a centre (an editor view the sheet covers): no pan would help.
  if (free.width < 2 * m || free.height < 2 * m) return null
  const inside = centre.x >= free.x + m && centre.x <= free.x + free.width - m && centre.y >= free.y + m && centre.y <= free.y + free.height - m
  if (inside) return null
  return { dx: centre.x - (free.x + free.width / 2), dy: centre.y - (free.y + free.height / 2) }
}

const right = new THREE.Vector3()
const up = new THREE.Vector3()
const forward = new THREE.Vector3()
const toObject = new THREE.Vector3()

/**
 * The move of `camera` (world units, in its own plane: no change of depth, so no zoom) that draws the point `world` `shift.dx` px further
 * left and `shift.dy` px further up, in a view `viewHeightPx` CSS px tall. Moved with the orbit's target, it is a pan.
 */
export function cameraShiftFor(camera: THREE.Camera, world: THREE.Vector3, shift: { dx: number; dy: number }, viewHeightPx: number): THREE.Vector3 {
  camera.updateMatrixWorld()
  right.setFromMatrixColumn(camera.matrixWorld, 0).normalize()
  up.setFromMatrixColumn(camera.matrixWorld, 1).normalize()
  let worldPerPx: number
  const ortho = camera as THREE.OrthographicCamera
  if (ortho.isOrthographicCamera) {
    worldPerPx = (ortho.top - ortho.bottom) / (ortho.zoom * viewHeightPx)
  } else {
    const cam = camera as THREE.PerspectiveCamera
    camera.getWorldDirection(forward)
    const depth = toObject.copy(world).sub(new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)).dot(forward)
    worldPerPx = (2 * depth * Math.tan((Math.PI * cam.fov) / 360)) / (cam.zoom * viewHeightPx)
  }
  return new THREE.Vector3().addScaledVector(right, shift.dx * worldPerPx).addScaledVector(up, -shift.dy * worldPerPx)
}

/** The once-per-selection rule: a selection may pan on the first frame the bottom sheet is open while it is selected. */
export class PanOnce {
  private seen: string | null = null
  private handled: string | null = null

  /** Whether `selectedId` is due its pan now. A change of selection (to nothing included) starts again. */
  due(selectedId: string | null, sheetOpen: boolean): boolean {
    if (selectedId !== this.seen) {
      this.seen = selectedId
      this.handled = null
    }
    return selectedId !== null && sheetOpen && this.handled !== selectedId
  }

  /** `selectedId` had its chance: no more pans until it is selected anew. */
  done(selectedId: string): void {
    this.handled = selectedId
  }
}
