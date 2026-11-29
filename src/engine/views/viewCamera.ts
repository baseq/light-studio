import { useShallow } from 'zustand/react/shallow'
import { liveShotId } from '../../store/resolvedNode'
import { cameraIdsInOrder, viewCameraOf } from '../../core/view/viewCamera'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'

/**
 * The camera the (single) camera view shows: in the classic layout the scene's active camera; on the stage screen (M3 Task 6) the camera
 * chosen for the view (src/core/view/viewCamera.ts: the selected camera, else the one closest to the selection, else the first added),
 * which never changes the active camera. Null when there is none. The view renderer and the DOM overlays read the same choice.
 */
export function useViewCameraId(): string | null {
  const stageScreen = useEditorStore((s) => s.stageScreen)
  const selectedId = useEditorStore((s) => s.selectedId)
  const shot = useEditorStore((s) => s.activeShotId)
  return useDocumentStore((s) => {
    const doc = s.doc
    if (!stageScreen) return doc.activeCameraId !== null && Object.hasOwn(doc.nodes, doc.activeCameraId) ? doc.activeCameraId : null
    return viewCameraOf(doc, liveShotId(doc, shot), selectedId)
  })
}

/** The cameras a camera grid shows, in the order they were added: every camera on the stage screen; none in the classic layout (no grid). */
export function useGridCameraIds(): string[] {
  const stageScreen = useEditorStore((s) => s.stageScreen)
  return useDocumentStore(useShallow((s) => (stageScreen ? cameraIdsInOrder(s.doc) : [])))
}
