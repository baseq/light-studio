import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { useDocumentStore } from '../store/documentStore'
import { OVERLAY_ONLY_KEYS, useEditorStore, type EditorState } from '../store/editorStore'
import { setFrameInvalidator } from './frames'
import { subscribeRegistry } from './objectRegistry'

/** True when an editor-state change touched only what DOM overlays read (the frame-guide toggles): the canvas needs no new frame. */
function overlayOnly(state: EditorState, prev: EditorState): boolean {
  let overlay = false
  for (const key of Object.keys(state) as (keyof EditorState)[]) {
    if (state[key] === prev[key]) continue
    if (!(OVERLAY_ONLY_KEYS as readonly string[]).includes(key)) return false
    overlay = true
  }
  return overlay
}

/**
 * Asks the on-demand viewport for a frame whenever something the scene shows may have changed without react-three-fiber noticing:
 * any document change (not the store's save status, which changes later on its own), any editor-state change except the frame-guide toggles
 * (selection, gizmo mode, view mode, clay, shot, false colour), an object being registered or unregistered, a canvas
 * resize, and the WebGL context coming back (the drawing buffer is empty again). A frame is cheap to ask for: requests coalesce.
 */
export function FrameRequester() {
  const invalidate = useThree((s) => s.invalidate)
  const canvas = useThree((s) => s.gl.domElement)
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  useEffect(() => {
    const ask = () => invalidate()
    setFrameInvalidator(ask)
    const unsubscribers = [useDocumentStore.subscribe((state, prev) => state.doc !== prev.doc && ask()), useEditorStore.subscribe((state, prev) => !overlayOnly(state, prev) && ask()), subscribeRegistry(ask)]
    canvas.addEventListener('webglcontextrestored', ask)
    ask()
    return () => {
      setFrameInvalidator(null)
      for (const u of unsubscribers) u()
      canvas.removeEventListener('webglcontextrestored', ask)
    }
  }, [invalidate, canvas])
  useEffect(() => {
    invalidate()
  }, [invalidate, width, height])
  return null
}
