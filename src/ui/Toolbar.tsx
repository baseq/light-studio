import { Redo2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { ROTATE_STEPS_DEG, TRANSLATE_STEPS } from '../core/math/snap'
import type { PropShape } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import type { GizmoMode } from '../store/editorStore'
import { useEditorStore } from '../store/editorStore'
import { LIGHT_PRESETS } from '../core/light/presets'
import { addLight, addProp, SHAPE_LABELS } from './actions'
import { Button } from './components/ui/button'
import { ImportModelButton } from './ImportModelButton'
import type { ImportResult } from './importModel'
import { ViewControls } from './ViewControls'

const MODES: [GizmoMode, string][] = [
  ['translate', 'Move'],
  ['rotate', 'Rotate'],
  ['scale', 'Scale'],
]

const selectClass = 'h-11 rounded-md border border-input bg-background px-2 text-sm'

export function Toolbar(props: { drawerButtons?: React.ReactNode; sceneMenu?: React.ReactNode; saveIndicator?: React.ReactNode; onImportModel?: ((file: File) => Promise<ImportResult>) | null }) {
  const [addOpen, setAddOpen] = useState(false)
  const mode = useEditorStore((s) => s.gizmoMode)
  const snap = useEditorStore((s) => s.snapEnabled)
  const translateStep = useEditorStore((s) => s.translateStep)
  const rotateStepDeg = useEditorStore((s) => s.rotateStepDeg)
  const canUndo = useDocumentStore((s) => s.canUndo)
  const canRedo = useDocumentStore((s) => s.canRedo)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const selectedId = useEditorStore((s) => s.selectedId)
  const lightSelected = useDocumentStore((s) => selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) && s.doc.nodes[selectedId]?.kind === 'light')
  const editor = useEditorStore.getState
  return (
    <div role="toolbar" aria-label="Toolbar" className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-2 py-1">
      <div data-slot="scene-menu">{props.sceneMenu}</div>
      {props.drawerButtons}
      <div className="relative">
        <Button aria-label="Add" aria-expanded={addOpen} aria-haspopup="true" disabled={readOnly} onClick={() => setAddOpen((o) => !o)}>
          Add
        </Button>
        {addOpen && (
          <div className="absolute left-0 top-full z-20 mt-1 flex max-h-[70vh] flex-col gap-1 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md">
            {(Object.keys(SHAPE_LABELS) as PropShape[]).map((shape) => (
              <Button
                key={shape}
                aria-label={SHAPE_LABELS[shape]}
                onClick={() => {
                  addProp(shape)
                  setAddOpen(false)
                }}
              >
                {SHAPE_LABELS[shape]}
              </Button>
            ))}
            <span className="px-2 pt-1 text-xs font-medium text-muted-foreground">Lights</span>
            {LIGHT_PRESETS.map((p) => (
              <Button
                key={p.id}
                aria-label={p.label}
                onClick={() => {
                  addLight(p.id)
                  setAddOpen(false)
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      <ImportModelButton onImport={props.onImportModel ?? null} />
      {MODES.map(([m, label]) => (
        <Button key={m} aria-label={label} aria-pressed={mode === m} disabled={m === 'scale' && lightSelected} variant={mode === m ? 'active' : 'default'} onClick={() => editor().setGizmoMode(m)}>
          {label}
        </Button>
      ))}
      <Button aria-label="Snap" aria-pressed={snap} variant={snap ? 'active' : 'default'} onClick={() => editor().setSnapEnabled(!snap)}>
        Snap
      </Button>
      <select aria-label="Move step" className={selectClass} value={translateStep} onChange={(e) => editor().setTranslateStep(Number(e.target.value))}>
        {TRANSLATE_STEPS.map((s) => (
          <option key={s} value={s}>
            {s} m
          </option>
        ))}
      </select>
      <select aria-label="Rotate step" className={selectClass} value={rotateStepDeg} onChange={(e) => editor().setRotateStepDeg(Number(e.target.value))}>
        {ROTATE_STEPS_DEG.map((s) => (
          <option key={s} value={s}>
            {s}°
          </option>
        ))}
      </select>
      <ViewControls />
      <Button aria-label="Undo" disabled={readOnly || !canUndo} onClick={() => useDocumentStore.getState().undo()}>
        <Undo2 size={18} />
      </Button>
      <Button aria-label="Redo" disabled={readOnly || !canRedo} onClick={() => useDocumentStore.getState().redo()}>
        <Redo2 size={18} />
      </Button>
      <div data-slot="save-indicator" className="ml-auto">{props.saveIndicator}</div>
    </div>
  )
}
