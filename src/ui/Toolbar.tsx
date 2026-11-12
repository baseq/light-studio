import { Redo2, Undo2 } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { ROTATE_STEPS_DEG, TRANSLATE_STEPS } from '../core/math/snap'
import type { PropShape } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import type { GizmoMode } from '../store/editorStore'
import { useEditorStore } from '../store/editorStore'
import { LIGHT_PRESETS } from '../core/light/presets'
import { addLight, addProp, addReferenceSphere, REFERENCE_LABELS, SHAPE_LABELS } from './actions'
import { Button } from './components/ui/button'
import { EnvironmentPanel, type BundledHdri } from './EnvironmentPanel'
import { ImportModelButton } from './ImportModelButton'
import type { ImportHdriResult } from './importHdri'
import type { ImportResult } from './importModel'
import { useDismiss } from './useDismiss'
import { ViewControls } from './ViewControls'

const MODES: [GizmoMode, string][] = [
  ['translate', 'Move'],
  ['rotate', 'Rotate'],
  ['scale', 'Scale'],
]

/** The environment panel as a popover under its button: it closes on Escape and on a press anywhere outside it. */
function EnvironmentPopover({ bundled, onImportHdri }: { bundled: BundledHdri[]; onImportHdri: ((file: File) => Promise<ImportHdriResult>) | null }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, root, close)
  return (
    <div ref={root} className="relative">
      <Button aria-label="Environment" aria-expanded={open} aria-haspopup="true" variant={open ? 'active' : 'default'} onClick={() => setOpen((o) => !o)}>
        Environment
      </Button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-[75vh] w-[min(22rem,92vw)] overflow-y-auto rounded-md border border-border bg-popover shadow-md">
          <EnvironmentPanel bundled={bundled} onImportHdri={onImportHdri} />
        </div>
      )}
    </div>
  )
}

const selectClass = 'h-11 rounded-md border border-input bg-background px-2 text-sm'

export function Toolbar(props: { drawerButtons?: React.ReactNode; sceneMenu?: React.ReactNode; saveIndicator?: React.ReactNode; onImportModel?: ((file: File) => Promise<ImportResult>) | null; bundledHdris?: BundledHdri[]; onImportHdri?: ((file: File) => Promise<ImportHdriResult>) | null }) {
  const [addOpen, setAddOpen] = useState(false)
  const addRoot = useRef<HTMLDivElement>(null)
  const closeAdd = useCallback(() => setAddOpen(false), [])
  useDismiss(addOpen, addRoot, closeAdd)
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
      <div data-slot="scene-menu" className="flex min-h-11 w-44 shrink-0 items-center">
        {props.sceneMenu}
      </div>
      {props.drawerButtons}
      <div ref={addRoot} className="relative">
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
            <span className="px-2 pt-1 text-xs font-medium text-muted-foreground">Reference</span>
            {(['chrome', 'grey18'] as const).map((surface) => (
              <Button
                key={surface}
                aria-label={REFERENCE_LABELS[surface]}
                onClick={() => {
                  addReferenceSphere(surface)
                  setAddOpen(false)
                }}
              >
                {REFERENCE_LABELS[surface]}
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
      <EnvironmentPopover bundled={props.bundledHdris ?? []} onImportHdri={props.onImportHdri ?? null} />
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
      {/* A fixed slot: the status text changing ("Opening your scene…", "Saved", "Unsaved changes") must not change how the toolbar wraps. */}
      <div data-slot="save-indicator" className="ml-auto flex min-h-11 w-40 shrink-0 items-center justify-end whitespace-nowrap">
        {props.saveIndicator}
      </div>
    </div>
  )
}
