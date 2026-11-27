import { useSyncExternalStore } from 'react'
import { liveViews, subscribeLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { addCamera } from './actions'
import { Button } from './components/ui/button'

/**
 * DOM drawn over the viewport's views (placed in the same box as the canvas): the line between the two views in split, and, where the camera
 * view would be, "No camera" with a button that adds one (the scene's first camera becomes the active camera).
 */
export function CameraViewOverlay() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  const noCamera = useDocumentStore((s) => s.doc.activeCameraId === null || !Object.hasOwn(s.doc.nodes, s.doc.activeCameraId))
  const readOnly = useDocumentStore((s) => s.readOnly)
  if (!views || layout === 'editor') return null
  const { camera, editor } = views.css
  return (
    <>
      {camera && editor && (
        <div
          aria-hidden="true"
          data-testid="view-divider"
          className="pointer-events-none absolute bg-border"
          style={
            views.arrangement === 'side-by-side'
              ? { left: camera.x - 0.5, top: 0, width: 1, height: camera.height }
              : { left: 0, top: camera.y + camera.height - 0.5, width: camera.width, height: 1 }
          }
        />
      )}
      {camera && noCamera && (
        <div
          role="region"
          aria-label="Camera view"
          // No background of its own: the canvas draws the camera rectangle black underneath. (An opaque box over part of the WebGL canvas
          // made headless Chromium drop the whole canvas from the page.)
          className="absolute flex flex-col items-center justify-center gap-3 text-sm text-white"
          style={{ left: camera.x, top: camera.y, width: camera.width, height: camera.height }}
        >
          <p>No camera</p>
          <Button disabled={readOnly} onClick={() => addCamera()}>
            Add camera
          </Button>
        </div>
      )}
    </>
  )
}
