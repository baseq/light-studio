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
  if (!root.visible) return
  if (root.userData[EDITOR_ONLY] === true) {
    root.visible = false
    hidden.push(root)
    return
  }
  const children = root.children
  for (let i = 0; i < children.length; i++) hideEditorOnly(children[i]!, hidden)
}

/** Shows again what `hideEditorOnly` hid, and empties the list. */
export function showHidden(hidden: THREE.Object3D[]): void {
  for (let i = 0; i < hidden.length; i++) hidden[i]!.visible = true
  hidden.length = 0
}
