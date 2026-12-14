import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect } from 'react'
import { onlyCameraExposureChanged } from '../core/scene/cameraSettings'
import { onlyViewerExposureChanged } from '../core/scene/viewerExposure'
import type { SceneDocument } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_VIEW_ONLY_KEYS, OVERLAY_ONLY_KEYS, useEditorStore, type EditorState } from '../store/editorStore'
import { markCameraViewDirty, requestEditorFrame, requestFrame, setFrameInvalidator } from './frames'
import { subscribeRegistry } from './objectRegistry'
import { useAppearanceStore } from '../store/appearanceStore'

/**
 * What an editor-state write changed of what the canvas shows: nothing (only what DOM overlays read, OVERLAY_ONLY_KEYS, or nothing at all:
 * a write of the values already there), the editor view alone (EDITOR_VIEW_ONLY_KEYS: the plan's pan and zoom, the projection), or more.
 */
function editorChange(state: EditorState, prev: EditorState): 'none' | 'editor' | 'canvas' {
  let editor = false
  for (const key of Object.keys(state) as (keyof EditorState)[]) {
    if (state[key] === prev[key]) continue
    if ((OVERLAY_ONLY_KEYS as readonly string[]).includes(key)) continue
    if (!(EDITOR_VIEW_ONLY_KEYS as readonly string[]).includes(key)) return 'canvas'
    editor = true
  }
  return editor ? 'editor' : 'none'
}

/**
 * Asks the on-demand viewport for a frame whenever something the scene shows may have changed without react-three-fiber noticing:
 * any document change (not the store's save status, which changes later on its own; a change to the viewer's exposure alone, or to
 * cameras' exposure settings alone, asks for an editor-only frame, in which the camera view presents its kept image), any editor-state change except the DOM-only keys
 * (selection, gizmo mode, view mode, clay, shot, false colour; a change to the plan's pan and zoom or the projection alone asks for an
 * editor-only frame), an object being registered or unregistered, a canvas
 * resize, and the WebGL context coming back (the drawing buffer is empty again). A frame is cheap to ask for: requests coalesce.
 */
export function FrameRequester() {
  const invalidate = useThree((s) => s.invalidate)
  const canvas = useThree((s) => s.gl.domElement)
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  const set = useThree((s) => s.set)
  const get = useThree((s) => s.get)
  // react-three-fiber's invalidate, as every component reads it from the store (its own prop updates when no frame is pending, drei's
  // controls, imperative requests), also marks the camera view to be drawn again: a frame from an unknown origin may change what the
  // camera sees. Only `requestEditorFrame` asks without marking it, through the invalidate as it was. A prop applied while a frame is
  // already pending does not come through here at all: see the gap described in src/engine/frames.ts.
  useLayoutEffect(() => {
    const raw = get().invalidate
    const wrapped = (frames?: number) => {
      markCameraViewDirty()
      raw(frames)
    }
    set({ invalidate: wrapped })
    setFrameInvalidator(() => raw())
    return () => {
      setFrameInvalidator(null)
      if (get().invalidate === wrapped) set({ invalidate: raw })
    }
  }, [get, set])
  useEffect(() => {
    const ask = () => requestFrame()
    // The viewer's exposure is what the editor view alone shows, and a camera's exposure (ISO, shutter, frame rate, ND) or frame guide is
    // applied by the camera view's display pass (or a DOM overlay): either way the camera view presents the image it kept, with the
    // exposure as it now is (no scene render, no depth of field).
    const askForDocument = (state: { doc: SceneDocument }, prev: { doc: SceneDocument }) => {
      if (state.doc === prev.doc) return
      if (onlyViewerExposureChanged(prev.doc, state.doc) || onlyCameraExposureChanged(prev.doc, state.doc)) requestEditorFrame()
      else ask()
    }
    const unsubscribers = [useDocumentStore.subscribe(askForDocument), useEditorStore.subscribe((state, prev) => {
        const change = editorChange(state, prev)
        if (change === 'canvas') ask()
        else if (change === 'editor') requestEditorFrame()
      }), subscribeRegistry(ask),
      // The plan is drawn in the appearance's palette (dark-appearance design); the camera view does not change with it.
      useAppearanceStore.subscribe((state, prev) => state.dark !== prev.dark && requestEditorFrame())]
    canvas.addEventListener('webglcontextrestored', ask)
    ask()
    return () => {
      for (const u of unsubscribers) u()
      canvas.removeEventListener('webglcontextrestored', ask)
    }
  }, [canvas])
  useEffect(() => {
    invalidate()
  }, [invalidate, width, height])
  return null
}
