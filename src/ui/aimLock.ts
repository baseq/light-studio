import { DEFAULT_TARGET_HEIGHT_M } from '../core/scene/aim'
import { hasTarget } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import { parentToWorld } from '../core/scene/world'
import type { SceneDocument } from '../core/schema/types'
import { getObstacleBoxes } from '../engine/obstacleBoxes'

/** Why an aimed light or camera cannot be turned directly (aim-lock design, rule 4): the ring's Rotate and the drawer's Rotation fields say so. */
export const AIMED_ROTATE_REASON = 'Aimed at its target: drag its target dot in the Plan, or Release aim'

/**
 * The name of the object an aimed node's target is on (aim-lock design, rule 10): the visible prop, model or wall whose world box holds the
 * target, the one with the nearest centre when several do; null when it is on none (or the node is free, or no canvas is up).
 */
export function aimedAtName(doc: SceneDocument, shotId: string | null, id: string): string | null {
  if (!Object.hasOwn(doc.nodes, id)) return null
  const seen = resolveNode(doc, shotId, id)
  if (!hasTarget(seen) || seen.target === null) return null
  const t = parentToWorld(doc, shotId, seen.parentId, seen.target)
  let best: { id: string; d: number } | null = null
  for (const b of getObstacleBoxes() ?? []) {
    if (b.id === undefined || !Object.hasOwn(doc.nodes, b.id)) continue
    const inside = t.x >= b.min.x && t.x <= b.max.x && t.y >= b.min.y && t.y <= b.max.y && t.z >= b.min.z && t.z <= b.max.z
    if (!inside) continue
    const d = Math.hypot(t.x - (b.min.x + b.max.x) / 2, t.y - (b.min.y + b.max.y) / 2, t.z - (b.min.z + b.max.z) / 2)
    if (!best || d < best.d) best = { id: b.id, d }
  }
  return best ? doc.nodes[best.id]!.name : null
}

/**
 * The height a target dropped at a floor point takes (aim-lock design, rule 8): the top, no higher than 1.6 m, of the visible prop or model
 * whose world box holds the point seen from above (the one with the nearest centre when several do); null over empty floor or a wall (the
 * target then keeps its height).
 */
export function subjectHeightAt(point: { x: number; z: number }): number | null {
  let best: { top: number; d: number } | null = null
  for (const b of getObstacleBoxes() ?? []) {
    if (b.kind === 'wall') continue
    if (point.x < b.min.x || point.x > b.max.x || point.z < b.min.z || point.z > b.max.z) continue
    const d = Math.hypot(point.x - (b.min.x + b.max.x) / 2, point.z - (b.min.z + b.max.z) / 2)
    if (!best || d < best.d) best = { top: b.max.y, d }
  }
  return best ? Math.min(best.top, DEFAULT_TARGET_HEIGHT_M) : null
}
