import { useEditorStore } from '../store/editorStore'
import type { HoldEvent } from './hold'
import { tapClaimed } from './tap'

/**
 * Opens the ring of a hold: the object's held, or the Add ring. A hold on nothing deselects, as a tap there does (owner decision 2026-12-16:
 * else a light added there would be aimed at an object selected long before, perhaps far away); not one on a gizmo handle standing over
 * empty floor, which the gizmo has claimed.
 */
export function openHoldRing(e: HoldEvent): void {
  const editor = useEditorStore.getState()
  if (e.nodeId === null && !tapClaimed()) editor.select(null)
  editor.openRing({ kind: e.nodeId === null ? 'add' : 'object', at: e.client, nodeId: e.nodeId, floorPoint: e.floorPoint, pointerId: e.pointerId })
}
