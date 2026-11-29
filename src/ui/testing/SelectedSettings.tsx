import { useEditorStore } from '../../store/editorStore'
import { NodeSettings } from '../InspectorPanel'

/**
 * Test only: the settings the drawer shows for the selected node (`NodeSettings`), or nothing with no selection, so the inspector's sections
 * can be tested without the stage screen around them.
 */
export function SelectedSettings() {
  const selectedId = useEditorStore((s) => s.selectedId)
  return selectedId === null ? null : <NodeSettings id={selectedId} />
}
