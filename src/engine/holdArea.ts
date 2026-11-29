import { useEditorStore } from '../store/editorStore'
import { inEditorView } from './views/viewState'

/**
 * Where a press-and-hold (or a right-click) may open a ring, for the viewport whose root is `root`: in the editor view only (the camera view's
 * are ignored), and nowhere in wall mode, where the plan's presses are the wall tool's (M3 Task 5): a held finger may be about to draw.
 */
export function editorHoldAccepts(root: HTMLElement): (clientX: number, clientY: number) => boolean {
  return (x, y) => {
    if (useEditorStore.getState().wallMode) return false
    const canvas = root.querySelector('canvas')
    return canvas !== null && inEditorView(x, y, canvas.getBoundingClientRect())
  }
}
