import { Redo2, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ROTATE_STEPS_DEG, TRANSLATE_STEPS } from '../core/math/snap'
import type { PropShape } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import type { GizmoMode } from '../store/editorStore'
import { useEditorStore } from '../store/editorStore'
import { LIGHT_PRESETS } from '../core/light/presets'
import { addCamera, addLight, addProp, addReferenceSphere, REFERENCE_LABELS, SHAPE_LABELS } from './actions'
import { Button } from './components/ui/button'
import { EnvironmentPanel, type BundledHdri } from './EnvironmentPanel'
import { ImportModelButton } from './ImportModelButton'
import type { ImportHdriResult } from './importHdri'
import type { ImportResult } from './importModel'
import { MenuBackdrop } from './MenuBackdrop'
import { Popup } from './Popup'
import { QualityControl } from './QualityControl'
import { useDismiss } from './useDismiss'
import { ViewControls } from './ViewControls'
import { ViewLayoutControls } from './ViewLayoutControls'

const MODES: [GizmoMode, string][] = [
  ['translate', 'Move'],
  ['rotate', 'Rotate'],
  ['scale', 'Scale'],
]

/** The environment panel as a popover under its button: it closes on Escape and on a press anywhere outside it. */
function EnvironmentPopover({ bundled, onImportHdri }: { bundled: BundledHdri[]; onImportHdri: ((file: File) => Promise<ImportHdriResult>) | null }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  // Closing by Escape or a tap outside puts focus back on the button that opened the menu.
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus()
  }, [])
  useDismiss(open, close)
  return (
    <div className={open ? 'relative z-[35]' : 'relative'}>
      {open && <MenuBackdrop onClose={close} />}
      <Button ref={anchor} aria-label="Environment" aria-expanded={open} aria-haspopup="true" variant={open ? 'active' : 'default'} onClick={() => setOpen((o) => !o)}>
        Environment
      </Button>
      {open && (
        <Popup anchor={anchor} className="w-[min(22rem,92vw)]">
          <EnvironmentPanel bundled={bundled} onImportHdri={onImportHdri} />
        </Popup>
      )}
    </div>
  )
}

const selectClass = 'h-11 rounded-md border border-input bg-background px-2 text-sm'

export function Toolbar(props: { drawerButtons?: React.ReactNode; sceneMenu?: React.ReactNode; onImportModel?: ((file: File) => Promise<ImportResult>) | null; bundledHdris?: BundledHdri[]; onImportHdri?: ((file: File) => Promise<ImportHdriResult>) | null }) {
  const [addOpen, setAddOpen] = useState(false)
  const addAnchor = useRef<HTMLButtonElement>(null)
  const closeAdd = useCallback(() => {
    setAddOpen(false)
    addAnchor.current?.focus()
  }, [])
  useDismiss(addOpen, closeAdd)
  const mode = useEditorStore((s) => s.gizmoMode)
  const snap = useEditorStore((s) => s.snapEnabled)
  const translateStep = useEditorStore((s) => s.translateStep)
  const rotateStepDeg = useEditorStore((s) => s.rotateStepDeg)
  const canUndo = useDocumentStore((s) => s.canUndo)
  const canRedo = useDocumentStore((s) => s.canRedo)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const selectedId = useEditorStore((s) => s.selectedId)
  // A light or a camera has no size to scale.
  const unscalable = useDocumentStore((s) => {
    const kind = selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) ? s.doc.nodes[selectedId]?.kind : undefined
    return kind === 'light' || kind === 'camera'
  })
  const sunSelected = useDocumentStore((s) => {
    const n = selectedId !== null && Object.hasOwn(s.doc.nodes, selectedId) ? s.doc.nodes[selectedId] : undefined
    return n?.kind === 'light' && n.lightType === 'sun'
  })
  const editor = useEditorStore.getState
  const scroller = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const updateEdges = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }))
  }, [])
  useEffect(() => {
    const el = scroller.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateEdges) // also fires once on observe
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    return () => observer.disconnect()
  }, [updateEdges])
  return (
    <div className="relative shrink-0 border-b border-border bg-card">
    {/* Never wraps: its height is one row at every width. What does not fit scrolls sideways (no scrollbar), and a fade shows which side has more. */}
    <div ref={scroller} role="toolbar" aria-label="Toolbar" onScroll={updateEdges} className="flex h-[52px] items-center gap-1 overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 [&_button]:px-2">
      <div data-slot="scene-menu" className="flex min-h-11 w-32 shrink-0 items-center">
        {props.sceneMenu}
      </div>
      {props.drawerButtons}
      <div className={addOpen ? 'relative z-[35]' : 'relative'}>
        {addOpen && <MenuBackdrop onClose={closeAdd} />}
        <Button ref={addAnchor} aria-label="Add" aria-expanded={addOpen} aria-haspopup="true" disabled={readOnly} onClick={() => setAddOpen((o) => !o)}>
          Add
        </Button>
        {addOpen && (
          <Popup anchor={addAnchor} className="flex flex-col gap-1 p-1">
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
            <span className="px-2 pt-1 text-xs font-medium text-muted-foreground">Cameras</span>
            <Button
              aria-label="Camera"
              onClick={() => {
                addCamera()
                setAddOpen(false)
              }}
            >
              Camera
            </Button>
          </Popup>
        )}
      </div>
      <ImportModelButton onImport={props.onImportModel ?? null} />
      <EnvironmentPopover bundled={props.bundledHdris ?? []} onImportHdri={props.onImportHdri ?? null} />
      {MODES.map(([m, label]) => (
        <Button key={m} aria-label={label} aria-pressed={mode === m} disabled={(m === 'scale' && unscalable) || (m === 'rotate' && sunSelected)} variant={mode === m ? 'active' : 'default'} onClick={() => editor().setGizmoMode(m)}>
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
      <ViewLayoutControls />
      <Button aria-label="Undo" disabled={readOnly || !canUndo} onClick={() => useDocumentStore.getState().undo()}>
        <Undo2 size={18} />
      </Button>
      <Button aria-label="Redo" disabled={readOnly || !canRedo} onClick={() => useDocumentStore.getState().redo()}>
        <Redo2 size={18} />
      </Button>
      {/* Last, after Undo and Redo: a device setting changed rarely, so it moves nothing that is used often. */}
      <QualityControl />
    </div>
    {edges.left && <div data-testid="toolbar-fade-left" aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-linear-to-r from-card to-transparent" />}
    {edges.right && <div data-testid="toolbar-fade-right" aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-linear-to-l from-card to-transparent" />}
    </div>
  )
}
