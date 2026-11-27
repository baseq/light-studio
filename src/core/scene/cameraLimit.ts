import type { SceneDocument } from '../schema/types'
import { descendantsOf } from './tree'

/** The most cameras a scene may hold (owner, M3 checkpoint 1). Scenes that already hold more open unchanged; they just get no more. */
export const MAX_CAMERAS = 4

/** The visible reason an add or a duplicate of a camera is not offered. */
export const CAMERA_LIMIT_REASON = `At most ${MAX_CAMERAS} cameras`

/** How many cameras the scene holds. */
export function cameraCount(doc: SceneDocument): number {
  return Object.values(doc.nodes).filter((n) => n.kind === 'camera').length
}

/** Whether one more camera may be added. */
export function canAddCamera(doc: SceneDocument): boolean {
  return cameraCount(doc) < MAX_CAMERAS
}

/** How many cameras the scene would hold after duplicating node `id` with everything under it. */
export function camerasAfterDuplicating(doc: SceneDocument, id: string): number {
  const copied = [id, ...descendantsOf(doc, id)].filter((n) => Object.hasOwn(doc.nodes, n) && doc.nodes[n]!.kind === 'camera').length
  return cameraCount(doc) + copied
}

/** Whether node `id` may be duplicated: it exists, and the copy brings no camera, or keeps the scene within the limit. */
export function canDuplicate(doc: SceneDocument, id: string): boolean {
  if (!Object.hasOwn(doc.nodes, id)) return false
  const after = camerasAfterDuplicating(doc, id)
  return after === cameraCount(doc) || after <= MAX_CAMERAS
}
