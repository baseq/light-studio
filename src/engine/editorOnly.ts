import type * as THREE from 'three'

/**
 * Objects with this `userData` flag (editor helpers, the gizmo, the grid, the work light) are editor aids: left out of a metered render and
 * never shown in the camera view.
 */
export const EDITOR_ONLY = 'editorOnly'

/**
 * Hides the visible editor-only subtrees under `root` (objects flagged `userData[EDITOR_ONLY]`) and records them in `hidden`, without
 * allocating (`hidden` is reused). The one way editor objects are left out: of a metered render and of the camera view. `showHidden` undoes it.
 */
export function hideEditorOnly(root: THREE.Object3D, hidden: THREE.Object3D[]): void {
  hideFlagged(root, EDITOR_ONLY, hidden)
}

/**
 * Objects with this `userData` flag (a bounce board's or diffusion frame's meshes, M3 Task 5c) are left out of the plan's render: the plan
 * draws them as its own symbols, and a panel's footprint would hide what is under it.
 */
export const PLAN_HIDDEN = 'planHidden'

/**
 * Objects with this `userData` flag (a soft box's body, drawn in the picture) are left out of a metered render: the meter reads the light
 * on the scene, not a lamp's housing in front of it. Unlike editor-only objects they are seen in the camera view.
 */
export const NOT_METERED = 'notMetered'

/**
 * Objects with this `userData` flag (a soft box's body) are no surface to rest on: a dropped prop passes through them to what is below,
 * as nothing is set on a soft box in a studio (owner decision, 2026-12-14). See `dropHeight` (src/engine/placement.ts).
 */
export const NOT_A_SURFACE = 'notASurface'

/** Hides the visible subtrees under `root` flagged `flag`, recording them in `hidden` (see `hideEditorOnly`). */
export function hideFlagged(root: THREE.Object3D, flag: string, hidden: THREE.Object3D[]): void {
  if (!root.visible) return
  if (root.userData[flag] === true) {
    root.visible = false
    hidden.push(root)
    return
  }
  const children = root.children
  for (let i = 0; i < children.length; i++) hideFlagged(children[i]!, flag, hidden)
}

/** Shows again what `hideEditorOnly` hid, and empties the list. */
export function showHidden(hidden: THREE.Object3D[]): void {
  for (let i = 0; i < hidden.length; i++) hidden[i]!.visible = true
  hidden.length = 0
}
