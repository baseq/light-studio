import type { ViewLayout } from '../store/editorStore'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'

const LAYOUTS: [ViewLayout, string, string][] = [
  ['editor', 'Editor view', 'Editor'],
  ['camera', 'Camera view', 'Camera'],
  ['split', 'Split view', 'Split'],
]

/** Which views the viewport shows: the editor view, the active camera's view, or both. Editor state: not saved, not undoable. */
export function ViewLayoutControls() {
  const layout = useEditorStore((s) => s.viewLayout)
  return (
    <div role="group" aria-label="View layout" className="flex gap-1">
      {LAYOUTS.map(([l, label, text]) => (
        <Button key={l} aria-label={label} aria-pressed={layout === l} variant={layout === l ? 'active' : 'default'} onClick={() => useEditorStore.getState().setViewLayout(l)}>
          {text}
        </Button>
      ))}
    </div>
  )
}
