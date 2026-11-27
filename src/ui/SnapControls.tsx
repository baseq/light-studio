import { ROTATE_STEPS_DEG, TRANSLATE_STEPS } from '../core/math/snap'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'

const selectClass = 'h-11 rounded-md border border-input bg-background px-2 text-sm'

const editor = () => useEditorStore.getState()

/**
 * Snapping: the Snap toggle and the Move step and Rotate step choices. Editor state: not saved, not undoable. `row` (the classic toolbar)
 * renders them side by side as the toolbar's own items; `column` (the stage layout's Snap settings) one under another with visible names.
 */
export function SnapControls({ layout }: { layout: 'row' | 'column' }) {
  const snap = useEditorStore((s) => s.snapEnabled)
  const translateStep = useEditorStore((s) => s.translateStep)
  const rotateStepDeg = useEditorStore((s) => s.rotateStepDeg)
  const toggle = (
    <Button aria-label="Snap" aria-pressed={snap} variant={snap ? 'active' : 'default'} onClick={() => editor().setSnapEnabled(!snap)}>
      Snap
    </Button>
  )
  const moveStep = (
    <select aria-label="Move step" className={selectClass} value={translateStep} onChange={(e) => editor().setTranslateStep(Number(e.target.value))}>
      {TRANSLATE_STEPS.map((s) => (
        <option key={s} value={s}>
          {s} m
        </option>
      ))}
    </select>
  )
  const rotateStep = (
    <select aria-label="Rotate step" className={selectClass} value={rotateStepDeg} onChange={(e) => editor().setRotateStepDeg(Number(e.target.value))}>
      {ROTATE_STEPS_DEG.map((s) => (
        <option key={s} value={s}>
          {s}°
        </option>
      ))}
    </select>
  )
  if (layout === 'row')
    return (
      <>
        {toggle}
        {moveStep}
        {rotateStep}
      </>
    )
  return (
    <div className="flex flex-col gap-3 p-3">
      {toggle}
      <div className="flex items-center justify-between gap-3 text-sm">
        <span aria-hidden="true">Move step</span>
        {moveStep}
      </div>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span aria-hidden="true">Rotate step</span>
        {rotateStep}
      </div>
    </div>
  )
}
