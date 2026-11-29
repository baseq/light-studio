import { useShallow } from 'zustand/react/shallow'
import { liveShotId } from '../../store/resolvedNode'
import { cameraIdsInOrder, viewCameraOf } from '../../core/view/viewCamera'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'

/**
 * The camera the (single) camera view shows (M3 Task 6): the camera chosen for the view (src/core/view/viewCamera.ts: the selected camera,
 * else the one closest to the selection, else the first added), which never changes the active camera. Null when there is none. The view
 * renderer and the DOM overlays read the same choice.
 */
export function useViewCameraId(): string | null {
  const selectedId = useEditorStore((s) => s.selectedId)
  const shot = useEditorStore((s) => s.activeShotId)
  return useDocumentStore((s) => viewCameraOf(s.doc, liveShotId(s.doc, shot), selectedId))
}

/** The cameras a camera grid shows: every camera, in the order they were added. */
export function useGridCameraIds(): string[] {
  return useDocumentStore(useShallow((s) => cameraIdsInOrder(s.doc)))
}
