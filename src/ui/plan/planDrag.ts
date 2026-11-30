import { useEffect } from 'react'
import { useEditorStore } from '../../store/editorStore'

/**
 * Fine (the toggle, or Shift held) and Snap (the toggle, or Ctrl or Cmd held) for a plan drag's pointer event (fine transform 6): the
 * plan overlay's handles and the side view's height handles.
 */
export function dragKeys(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): { fine: boolean; snap: boolean } {
  const editor = useEditorStore.getState()
  return { fine: editor.fineEnabled || e.shiftKey, snap: editor.snapEnabled || e.ctrlKey || e.metaKey }
}

/** A handle taken away mid-drag (deselected, the plan left) leaves no readout behind. `drag` is the handle's drag ref (set while dragging). */
export function useReadoutClearedOnUnmount(drag: { current: unknown }): void {
  useEffect(
    () => () => {
      if (drag.current) useEditorStore.getState().setDragReadout(null)
    },
    [drag],
  )
}
