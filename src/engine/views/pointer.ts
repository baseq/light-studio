import { events as createPointerEvents, type EventManager, type RootStore } from '@react-three/fiber'
import { useEditorStore } from '../../store/editorStore'
import { editorPointer, editorRectOnPage, inEditorView } from './viewState'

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

/** A gizmo pointer as given to three: in editor-view pixels (from the view's top left) and on the page (CSS px), with the drag's modifiers (Shift: Fine; Ctrl or Cmd: Snap). */
export type GizmoPointer = { editorPx: { x: number; y: number }; page: { x: number; y: number }; shift: boolean; ctrl: boolean }

/**
 * The pointer as three-stdlib's TransformControls wants it (`getPointer`), measured across the editor view of `canvas`. `record` is handed
 * every pointer given to three, in the same place it is computed (the swept-angle turn and the drag readout follow it). `offset` moves the
 * page point first (a press near a handle grabs it from there, see `grabNearMiss`): three and the record both get the moved point.
 */
export function editorGizmoPointer(canvas: HTMLCanvasElement, record?: (p: GizmoPointer) => void, offset?: () => { dx: number; dy: number }) {
  return (event: PointerEvent): { x: number; y: number; button: number } => {
    const rect = canvas.getBoundingClientRect()
    const o = offset?.() ?? { dx: 0, dy: 0 }
    const page = { x: event.clientX + o.dx, y: event.clientY + o.dy }
    const p = editorPointer(page.x, page.y, rect) ?? { x: 0, y: 0 }
    if (record) {
      const editor = editorRectOnPage(rect)
      record({
        editorPx: { x: page.x - (editor?.x ?? rect.left), y: page.y - (editor?.y ?? rect.top) },
        page,
        shift: event.shiftKey === true,
        ctrl: event.ctrlKey === true || event.metaKey === true,
      })
    }
    return { x: p.x, y: p.y, button: event.button }
  }
}
