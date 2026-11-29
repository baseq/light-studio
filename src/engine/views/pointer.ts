import { events as createPointerEvents, type EventManager, type RootStore } from '@react-three/fiber'
import { useEditorStore } from '../../store/editorStore'
import { editorPointer, inEditorView } from './viewState'

/**
 * Pointer input acts in the editor view only, in its own coordinates. One mechanism serves taps on nodes, the gizmo and orbiting:
 *
 * - react-three-fiber's raycasts (taps on nodes): `createEditorEvents` computes the pointer across the editor rectangle, and casts no ray
 *   for a pointer outside it (or under the camera view's inset, which is drawn over it), so nothing there is hit.
 * - the transform gizmo: `editorGizmoPointer` replaces its pointer computation (three-stdlib measures the whole element).
 * - a gesture that starts outside the editor view (in the camera view) never reaches the canvas's listeners at all: the viewport stops it
 *   (see `Viewport`), so it neither orbits, nor drags the gizmo, nor selects or deselects. A drag that starts in the editor view and moves
 *   over the camera view carries on, with the pointer beyond -1..1.
 */
export function createEditorEvents(store: RootStore): EventManager<HTMLElement> {
  const base = createPointerEvents(store)
  return {
    ...base,
    compute(event, state) {
      // The plan picks for itself (PlanControls, by symbols and from straight above): no ray, so no node's tap handler runs there.
      if (useEditorStore.getState().editorProjection === 'plan') return
      const rect = state.gl.domElement.getBoundingClientRect()
      const p = editorPointer(event.clientX, event.clientY, rect)
      // Outside the editor view's visible part (beyond its rectangle, or under the camera view's inset) no ray is cast: react-three-fiber
      // then skips raycasting for this event.
      if (!p || !inEditorView(event.clientX, event.clientY, rect)) return
      state.pointer.set(p.x, p.y)
      state.raycaster.setFromCamera(state.pointer, state.camera)
    },
  }
}

/** The pointer as three-stdlib's TransformControls wants it (`getPointer`), measured across the editor view of `canvas`. */
export function editorGizmoPointer(canvas: HTMLCanvasElement) {
  return (event: PointerEvent): { x: number; y: number; button: number } => {
    const p = editorPointer(event.clientX, event.clientY, canvas.getBoundingClientRect()) ?? { x: 0, y: 0 }
    return { x: p.x, y: p.y, button: event.button }
  }
}
