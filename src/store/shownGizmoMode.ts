import { hasTarget } from '../core/scene/edit'
import type { SceneNode } from '../core/schema/types'
import type { GizmoMode } from './editorStore'

/**
 * The mode the gizmo shows for a node (as seen in the active shot) in `mode`: a wall moves only; a light, camera, board or frame has no
 * scale; a sun, and an aimed light or camera, is not turned directly (aim-lock design, rule 4). Those show the move handles instead. The
 * gizmo and the Transform bar (which presses this mode's button) share it.
 */
export function shownGizmoMode(mode: GizmoMode, node: SceneNode | null): GizmoMode {
  if (!node) return mode
  if (node.kind === 'wall') return 'translate'
  const unscalable = node.kind === 'light' || node.kind === 'camera' || node.kind === 'board' || node.kind === 'frame'
  if (unscalable && mode === 'scale') return 'translate'
  const sun = node.kind === 'light' && node.lightType === 'sun'
  const aimed = hasTarget(node) && node.target !== null
  if ((sun || aimed) && mode === 'rotate') return 'translate'
  return mode
}
