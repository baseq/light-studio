import type { ViewLayout } from '../store/editorStore'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'

const LAYOUTS: [ViewLayout, string, string][] = [
  ['editor', 'Editor view', 'Editor'],
  ['camera', 'Camera view', 'Camera'],
  ['split', 'Split view', 'Split'],
]

/**
 * Which views the viewport shows: the editor view, the active camera's view, or both; and the camera view's depth of field. Editor state:
 * not saved, not undoable. "Blur limited" says the camera view drew some blur circles smaller than the lens makes them (the depth of field's
 * maximum, docs/known-limitations.md).
 */
export function ViewLayoutControls() {
  const layout = useEditorStore((s) => s.viewLayout)
  const dof = useEditorStore((s) => s.depthOfField)
  const unavailable = useEditorStore((s) => s.depthOfFieldUnavailable)
  const limited = useEditorStore((s) => s.blurLimited)
  return (
    <div role="group" aria-label="View layout" className="flex items-center gap-1">
      {LAYOUTS.map(([l, label, text]) => (
        <Button key={l} aria-label={label} aria-pressed={layout === l} variant={layout === l ? 'active' : 'default'} onClick={() => useEditorStore.getState().setViewLayout(l)}>
          {text}
        </Button>
      ))}
      <Button
        aria-pressed={dof && !unavailable}
        aria-describedby={unavailable ? 'depth-of-field-help' : undefined}
        variant={dof && !unavailable ? 'active' : 'default'}
        disabled={unavailable}
        onClick={() => useEditorStore.getState().setDepthOfField(!dof)}
        className="whitespace-nowrap"
      >
        Depth of field
      </Button>
      {unavailable && (
        <span id="depth-of-field-help" className="whitespace-nowrap px-1 text-xs text-muted-foreground">
          Not available on this device
        </span>
      )}
      {/* Always mounted, so a screen reader announces the text when it appears. */}
      <span role="status" className="whitespace-nowrap px-1 text-xs text-muted-foreground">
        {limited && dof && !unavailable && layout !== 'editor' ? 'Blur limited' : ''}
      </span>
    </div>
  )
}
