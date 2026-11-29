import { useSyncExternalStore } from 'react'
import { useViewCameraId } from '../engine/views/viewCamera'
import { liveViews, subscribeLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { addCamera } from './actions'
import { Button } from './components/ui/button'

/**
 * DOM drawn over the viewport's views (placed in the same box as the canvas): the line between the two views in split, and, where the camera
 * view would be, "No camera" with a button that adds one (the scene's first camera becomes the active camera). Only the button takes presses,
 * so an editor inset under the region still gets its own.
 */
export function CameraViewOverlay() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  // The camera the camera view shows (the active camera, or on the stage screen the one chosen for the view); none: no camera to show.
  const noCamera = useViewCameraId() === null
  const readOnly = useDocumentStore((s) => s.readOnly)
  if (!views || layout === 'editor') return null
  const { camera, editor } = views.css
  return (
    <>
      {camera && editor && views.arrangement !== 'inset' && (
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
          className="pointer-events-none absolute flex flex-col items-center justify-center gap-3 text-sm text-white"
          style={{ left: camera.x, top: camera.y, width: camera.width, height: camera.height }}
        >
          <p>No camera</p>
          <Button className="pointer-events-auto" disabled={readOnly} onClick={() => addCamera()}>
            Add camera
          </Button>
        </div>
      )}
    </>
  )
}
