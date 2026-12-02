import { readTransform } from '../engine/commitTransform'
import { getObject } from '../engine/objectRegistry'
import type { Transform } from '../core/schema/types'
import { useEditorStore } from '../store/editorStore'

/**
 * The node's transform to show in its drawer (live-fields design, rule 1): while a drag runs (every drag shows the drag readout, and sets it
 * on each move, so this re-renders as it goes), the registered object's own transform as the drag has it; otherwise `saved`. A node that is
 * not being dragged has its object where its saved transform puts it, so it shows the same either way.
 */
export function useLiveTransform(id: string, saved: Transform): Transform {
  const dragging = useEditorStore((s) => s.dragReadout)
  if (!dragging) return saved
  const object = getObject(id)
  return object ? readTransform(object) : saved
}
