import { resolveNode } from '../scene/resolve'
import { transformOf } from '../scene/walls'
import { parentToWorld } from '../scene/world'
import type { SceneDocument, Vec3 } from '../schema/types'

/** A camera and where it is in the world. */
export type CameraPlace = { id: string; position: Vec3 }

const distanceSq = (a: Vec3, b: Vec3) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2

/**
 * Which camera the split view and the inset's small camera view show (owner C1-11), from the scene's cameras in the order they were added
 * and the selection (its id and world position; null: nothing selected): the selected camera, if a camera is selected; otherwise the camera
 * closest to the selected object, by the distance between world positions (a tie: the one added first); otherwise the first camera added.
 * Null without cameras. A view choice only: it never changes the scene's active camera.
 */
export function viewCameraId(cameras: readonly CameraPlace[], selected: CameraPlace | null): string | null {
  if (cameras.length === 0) return null
  if (selected === null) return cameras[0]!.id
  if (cameras.some((c) => c.id === selected.id)) return selected.id
  let best = cameras[0]!
  let bestD = distanceSq(best.position, selected.position)
  for (const c of cameras) {
    const d = distanceSq(c.position, selected.position)
    if (d < bestD) {
      best = c
      bestD = d
    }
  }
  return best.id
}

/** A node's origin in the world, as seen in a shot (null: the base scene). */
function worldPositionOf(doc: SceneDocument, shotId: string | null, id: string): Vec3 {
  const n = resolveNode(doc, shotId, id)
  return parentToWorld(doc, shotId, n.parentId, transformOf(n).position)
}

/** The ids of the scene's cameras in the order they were added (`nodeOrder`: an add appends, a delete removes). */
export function cameraIdsInOrder(doc: SceneDocument): string[] {
  return doc.nodeOrder.filter((id) => Object.hasOwn(doc.nodes, id) && doc.nodes[id]!.kind === 'camera')
}

/** The scene's cameras in the order they were added, at their world positions in a shot. */
export function camerasInOrder(doc: SceneDocument, shotId: string | null): CameraPlace[] {
  return cameraIdsInOrder(doc).map((id) => ({ id, position: worldPositionOf(doc, shotId, id) }))
}

/** `viewCameraId` for a scene document, a shot and the selected node's id (a selection no longer in the scene counts as none). */
export function viewCameraOf(doc: SceneDocument, shotId: string | null, selectedId: string | null): string | null {
  const cameras = camerasInOrder(doc, shotId)
  const selected = selectedId !== null && Object.hasOwn(doc.nodes, selectedId) ? { id: selectedId, position: worldPositionOf(doc, shotId, selectedId) } : null
  return viewCameraId(cameras, selected)
}
