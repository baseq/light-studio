import type { EditorState, ViewLayout } from '../store/editorStore'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'

const LAYOUTS: [ViewLayout, string, string][] = [
  ['editor', 'Editor view', 'Editor'],
  ['camera', 'Camera view', 'Camera'],
  ['split', 'Split view', 'Split'],
]

/** The frame-guide overlays the user can add to the delivery frame (which shows whenever the camera has a guide). */
const OVERLAYS: [keyof Pick<EditorState, 'actionSafe' | 'titleSafe' | 'centreCross'>, string][] = [
  ['actionSafe', 'Action safe'],
  ['titleSafe', 'Title safe'],
  ['centreCross', 'Centre cross'],
]

/** A toggle named by its visible text (its accessible name), disabled with a visible reason when the device cannot do it. */
function Toggle({ on, unavailable, helpId, onToggle, children }: { on: boolean; unavailable?: boolean; helpId?: string; onToggle(): void; children: string }) {
  return (
    <>
      <Button
        aria-pressed={on && !unavailable}
        aria-describedby={unavailable ? helpId : undefined}
        variant={on && !unavailable ? 'active' : 'default'}
        disabled={unavailable}
        onClick={onToggle}
        className="whitespace-nowrap"
      >
        {children}
      </Button>
      {unavailable && (
        <span id={helpId} className="whitespace-nowrap px-1 text-xs text-muted-foreground">
          Not available on this device
        </span>
      )}
    </>
  )
}

/**
 * Which views the viewport shows: the editor view, the active camera's view, or both; and the camera view's depth of field, false colour
 * and frame-guide overlays. Editor state: not saved, not undoable. "Blur limited" says the camera view drew some blur circles smaller than
 * the lens makes them (the depth of field's maximum, docs/known-limitations.md).
 */
export function ViewLayoutControls() {
  const layout = useEditorStore((s) => s.viewLayout)
  const dof = useEditorStore((s) => s.depthOfField)
  const unavailable = useEditorStore((s) => s.depthOfFieldUnavailable)
  const limited = useEditorStore((s) => s.blurLimited)
  const falseColour = useEditorStore((s) => s.falseColour)
  const falseColourUnavailable = useEditorStore((s) => s.falseColourUnavailable)
  const overlays = [useEditorStore((s) => s.actionSafe), useEditorStore((s) => s.titleSafe), useEditorStore((s) => s.centreCross)]
  return (
    <div role="group" aria-label="View layout" className="flex items-center gap-1">
      {LAYOUTS.map(([l, label, text]) => (
        <Button key={l} aria-label={label} aria-pressed={layout === l} variant={layout === l ? 'active' : 'default'} onClick={() => useEditorStore.getState().setViewLayout(l)}>
          {text}
        </Button>
      ))}
      <Toggle on={dof} unavailable={unavailable} helpId="depth-of-field-help" onToggle={() => useEditorStore.getState().setDepthOfField(!dof)}>
        Depth of field
      </Toggle>
      <Toggle on={falseColour} unavailable={falseColourUnavailable} helpId="false-colour-help" onToggle={() => useEditorStore.getState().setFalseColour(!falseColour)}>
        False colour
      </Toggle>
      {OVERLAYS.map(([key, text], i) => (
        <Toggle key={key} on={overlays[i]!} onToggle={() => useEditorStore.setState({ [key]: !overlays[i] })}>
          {text}
        </Toggle>
      ))}
      {/* Always mounted, so a screen reader announces the text when it appears. */}
      <span role="status" className="whitespace-nowrap px-1 text-xs text-muted-foreground">
        {limited && dof && !unavailable && layout !== 'editor' ? 'Blur limited' : ''}
      </span>
    </div>
  )
}
