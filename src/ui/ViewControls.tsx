import { useEditorStore } from '../store/editorStore'
import type { ViewMode } from '../store/editorStore'
import { Button } from './components/ui/button'

const MODES: [ViewMode, string][] = [
  ['layout', 'Layout'],
  ['lit', 'Lit'],
]

/** The Layout / Lit switch and the Clay toggle. Editor state: not saved, not undoable. */
export function ViewControls() {
  const viewMode = useEditorStore((s) => s.viewMode)
  const clay = useEditorStore((s) => s.clay)
  return (
    <>
      <div role="group" aria-label="View" className="flex gap-1">
        {MODES.map(([m, label]) => (
          <Button key={m} aria-label={label} aria-pressed={viewMode === m} variant={viewMode === m ? 'active' : 'default'} onClick={() => useEditorStore.getState().setViewMode(m)}>
            {label}
          </Button>
        ))}
      </div>
      <Button aria-label="Clay" aria-pressed={clay} variant={clay ? 'active' : 'default'} onClick={() => useEditorStore.getState().setClay(!clay)}>
        Clay
      </Button>
    </>
  )
}
