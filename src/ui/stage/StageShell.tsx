import { ArrowLeftRight, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Vec3 } from '../../core/schema/types'
import { setPlanFitInsets } from '../../engine/plan/planScene'
import { HOLD_MS, HOLD_SLOP_PX } from '../../engine/hold'
import { setCameraGridInsets } from '../../engine/views/gridInsets'
import { useViewCameraId } from '../../engine/views/viewCamera'
import { editorRectOnPage, liveViews, subscribeLiveViews, type LiveTile } from '../../engine/views/viewState'
import type { Rect } from '../../core/view/viewRects'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { useResolvedNode } from '../../store/resolvedNode'
import { CameraViewOverlay } from '../CameraViewOverlay'
import { DragReadout } from '../DragReadout'
import { EditorNotice } from '../EditorNotice'
import { LiveAnnouncer } from '../announcer'
import { HoldHint } from '../HoldHint'
import { Button } from '../components/ui/button'
import { EnvironmentPanel, type BundledHdri } from '../EnvironmentPanel'
import { editorInsetHole, FalseColourLegend, FrameGuides } from '../FrameGuides'
import { HierarchyPanel } from '../HierarchyPanel'
import type { ImportHdriResult } from '../importHdri'
import type { ImportResult } from '../importModel'
import { NodeSettings } from '../InspectorPanel'
import { PlanOverlay } from '../plan/PlanOverlay'
import { SideView } from '../plan/SideView'
import { WallTool } from '../plan/WallTool'
import { QualitySettings } from '../QualitySettings'
import { Ring, ringRadius } from '../ring/Ring'
import { ringBesideButton } from '../ring/ringLayout'
import { SnapControls } from '../SnapControls'
import { TransformBar } from '../TransformBar'
import { useShortcuts } from '../useShortcuts'
import { Drawer, DrawerHandle } from './Drawer'
import { ringArea, stageGeometry, type StageGeometry } from './geometry'
import { ScenePill } from './ScenePill'
import { OptionsMenu } from './OptionsMenu'
import { Sheet } from './Sheet'
import { addRingItems, objectRingItems, runRingItem } from './stageRings'
import { FLOATING, StageSwitch, ViewSwitch } from './StageSwitch'

/** What either screen gets from the app (see AppShell). */
export type ShellProps = {
  viewport: ReactNode
  sceneMenu?: ReactNode
  saveIndicator?: ReactNode
  /** Text for a notice shown over the top of the scene. */
  banner?: string | null
  /** A control shown with the banner, such as Retry. */
  bannerAction?: ReactNode
  /** Imports a model file (placed over `at`, a point on the floor, when given); null while no storage is available, which disables it. */
  onImportModel?: ((file: File, at?: Vec3) => Promise<ImportResult>) | null
  /** The bundled HDRIs the environment panel offers. */
  bundledHdris?: BundledHdri[]
  /** Imports an HDRI file; null while no storage is available, which disables the control. */
  onImportHdri?: ((file: File) => Promise<ImportHdriResult>) | null
  /** Modal dialogs, rendered last. */
  dialog?: ReactNode
}

type Size = { width: number; height: number }
let size: Size = { width: 0, height: 0 }
const readSize = (): Size => {
  if (size.width !== window.innerWidth || size.height !== window.innerHeight) size = { width: window.innerWidth, height: window.innerHeight }
  return size
}
const onResize = (cb: () => void) => {
  window.addEventListener('resize', cb)
  return () => window.removeEventListener('resize', cb)
}
/** The window's size, followed as it changes (rotating a tablet). */
const useWindowSize = (): Size => useSyncExternalStore(onResize, readSize)

/** What the drawer shows: the selection; with nothing selected, the environment in the Light stage or the camera the view shows in the Camera stage. */
type Entry = { kind: 'node'; id: string } | { kind: 'environment' } | { kind: 'camera'; id: string }

function useDrawerEntry(): Entry | null {
  const selectedId = useEditorStore((s) => s.selectedId)
  const stage = useEditorStore((s) => s.stage)
  // The camera the view shows (ruling R6-2): on the stage screen the one chosen for the view, which with nothing selected is the first added.
  const viewCameraId = useViewCameraId()
  if (selectedId !== null) return { kind: 'node', id: selectedId }
  if (stage === 'light') return { kind: 'environment' }
  if (stage === 'camera' && viewCameraId !== null) return { kind: 'camera', id: viewCameraId }
  return null
}

const ENTRY_LABEL: Record<Entry['kind'], string> = { node: 'Settings', environment: 'Environment', camera: 'Camera settings' }

/** The open ring with the current stage's items (or its node's), wired to the actions; keyed by its identity so a new ring starts afresh. */
function StageRing({ area, canImport, importModel, showQuality, showSnap, addButton }: { area: StageArea; canImport: boolean; importModel(at: Vec3 | null): void; showQuality(): void; showSnap(): void; addButton: RefObject<HTMLButtonElement | null> }) {
  const ring = useEditorStore((s) => s.ring)
  const stage = useEditorStore((s) => s.stage)
  // What the items show (on, disabled) is read when they are built: follow it here so an open ring stays current.
  useEditorStore(useShallow((s) => [s.viewMode, s.clay, s.viewLayout, s.depthOfField, s.falseColour, s.depthOfFieldUnavailable, s.falseColourUnavailable, s.snapEnabled]))
  useDocumentStore(useShallow((s) => [s.readOnly, s.doc.activeCameraId]))
  const node = useResolvedNode(ring?.nodeId ?? '')
  const activeCameraId = useDocumentStore((s) => s.doc.activeCameraId)
  if (!ring) return null
  if (ring.kind === 'object' && !node) return null
  const items = node ? objectRingItems(node, node.id === activeCameraId, { floorPoint: ring.floorPoint }) : addRingItems(stage, { canImport })
  const close = () => useEditorStore.getState().closeRing()
  return (
    <Ring
      key={`${ring.kind}:${ring.nodeId}:${ring.at.x},${ring.at.y}:${ring.pointerId}`}
      label={node ? node.name : 'Add'}
      items={items}
      at={ring.at}
      area={area(ring.fromButton === true)}
      onPick={(id) => {
        close()
        runRingItem(id, { floorPoint: ring.floorPoint, nodeId: ring.nodeId, at: ring.at, importModel, showQuality, showSnap })
      }}
      onClose={() => {
        close()
        // Closed by Escape or a tap outside, the Add button's ring puts focus back on the button, as the scene menu does.
        if (ring.fromButton) addButton.current?.focus()
      }}
      activePointerId={ring.pointerId ?? undefined}
    />
  )
}

/** The ring area for a hold's ring or a button's, worked out when a ring is drawn (the editor view's rectangle can change with the view layout). */
type StageArea = (fromButton: boolean) => { x: number; y: number; width: number; height: number }

/**
 * Where a ring may lie: a hold's ring in the editor view (it places objects there), a button's ring anywhere in the visible scene (the
 * canvas, whichever views it shows), in both cases below the top bar and clear of the open drawer.
 */
function ringAreaFor(win: Size, g: StageGeometry, drawerOpen: boolean, fromButton: boolean) {
  // The viewport fills the window: its canvas is the window's rectangle.
  const canvas = { x: 0, y: 0, width: win.width, height: win.height }
  // The editor as the inset (M3 Task 6) is too small for a ring: a hold there opens it at the finger, anywhere in the visible scene.
  const small = liveViews()?.inset === 'editor'
  const editor = fromButton || small ? canvas : (editorRectOnPage({ left: 0, top: 0, width: win.width, height: win.height }) ?? canvas)
  return ringArea(editor, g, drawerOpen)
}

/** The bottom controls' row, from the bottom of the visible area: the Add button (56 px, 16 px from the edge) and 8 px clear above it. */
export const BOTTOM_CONTROLS_ROW_PX = 16 + 56 + 8

/**
 * The part of the plan in view for its overlay and side view: the visible scene (`ringArea`), and, where the camera view is the inset over
 * the plan (bottom left), only what lies right of it (the scale bar and the side view are placed clear of it).
 */
function planVisible(editor: Rect, g: StageGeometry, drawerOpen: boolean): Rect {
  const a = ringArea(editor, g, drawerOpen)
  const views = liveViews()
  const over = views?.inset === 'camera' ? views.css.camera : null
  if (!over) return a
  const left = Math.max(a.x, over.x + over.width)
  return { ...a, x: left, width: Math.max(0, a.x + a.width - left) }
}

/**
 * "Close camera view": a 44 px button on the top right corner of the camera view's visible part (below the top bar, left of the open drawer),
 * shown whenever the camera view is (split or camera layout, in every stage). It is a page control over the camera rectangle, not part of
 * the camera image, and takes no input from the canvas; it returns to the editor view alone.
 */
function CloseCameraView({ win, g, drawerOpen }: { win: Size; g: StageGeometry; drawerOpen: boolean }) {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  const camera = views?.css.camera ?? null
  if (layout === 'editor' || !camera || win.width === 0) return null
  // The canvas fills the window: the camera rectangle is in page coordinates. As the inset, the camera view's top right corner has Swap
  // views: this sits left of it. With a grid, one button for the whole grid.
  const shown = ringArea(camera, g, drawerOpen)
  if (shown.width < 60 || shown.height < 60) return null
  const beside = views?.inset === 'camera' ? 44 + 8 : 0
  return (
    <Button
      aria-label="Close camera view"
      title="Close camera view"
      className="absolute z-10 size-11 rounded-full bg-card/90 p-0 shadow-md backdrop-blur-sm"
      style={{ left: shown.x + shown.width - 8 - 44 - beside, top: shown.y + 8 }}
      // Temporary (ruling R6-4): not the stage's chosen layout, so the stage's own comes back when it is entered again.
      onClick={() => useEditorStore.getState().closeCameraView()}
    >
      <X size={20} />
    </Button>
  )
}

/**
 * The inset layout's frame (M3 Task 6): an outline around the small view, whichever it is, and "Swap views", a 44 px button on its top right
 * corner, which exchanges the large and the small view.
 */
function InsetFrame() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const small = views?.inset ? (views.inset === 'editor' ? views.css.editor : views.css.camera) : null
  if (!small || small.width < 60 || small.height < 60) return null
  return (
    <>
      <div
        aria-hidden="true"
        data-testid="inset-frame"
        data-inset={views!.inset!}
        className="pointer-events-none absolute z-[6] rounded-[2px]"
        style={{ left: small.x, top: small.y, width: small.width, height: small.height, boxShadow: '0 0 0 2px rgba(255, 255, 255, 0.85), 0 6px 18px 2px rgba(0, 0, 0, 0.45)' }}
      />
      <Button
        aria-label="Swap views"
        title="Swap views"
        className="absolute z-10 size-11 rounded-full bg-card/90 p-0 shadow-md backdrop-blur-sm"
        style={{ left: small.x + small.width - 8 - 44, top: small.y + 8 }}
        onClick={() => useEditorStore.getState().toggleInsetSwapped()}
      >
        <ArrowLeftRight size={20} />
      </Button>
    </>
  )
}

/** The highlight around the selected camera's tile (2 px). */
const TILE_SELECTED = '#3b82f6'

/**
 * The camera grid's tiles (owner C1-9): a tap on a tile selects its camera (which opens its drawer). The tiles take taps only: no ring, hold
 * or drag (they are page buttons over the canvas, so the canvas's gestures never see them; the long-press menu is prevented). The selected
 * camera's tile has a 2 px outline. Where the editor view is the inset over the grid, the tiles leave it its presses (a hole).
 */
function CameraGrid() {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  const tiles = views?.tiles ?? null
  if (!views || layout === 'editor' || !tiles) return null
  return (
    <div data-testid="camera-grid" className="pointer-events-none absolute inset-0" style={{ clipPath: editorInsetHole(views) }}>
      {tiles.map((t, i) => (
        <GridTile key={`${i}:${t.cameraId}`} tile={t} />
      ))}
    </div>
  )
}

function GridTile({ tile }: { tile: LiveTile }) {
  const name = useDocumentStore((s) => (Object.hasOwn(s.doc.nodes, tile.cameraId) ? s.doc.nodes[tile.cameraId]!.name : ''))
  const selected = useEditorStore((s) => s.selectedId === tile.cameraId)
  // A tap only: a press held past the hold time, or one that moved past the hold's wobble allowance, selects nothing (review M3).
  const press = useRef<{ x: number; y: number; at: number; moved: boolean } | null>(null)
  const r = tile.rect
  return (
    <button
      type="button"
      aria-label={`Select ${name}`}
      aria-pressed={selected}
      data-testid="camera-tile"
      data-camera-id={tile.cameraId}
      className="pointer-events-auto absolute select-none bg-transparent p-0 focus-visible:outline-none"
      style={{
        left: r.x,
        top: r.y,
        width: r.width,
        height: r.height,
        WebkitTouchCallout: 'none',
        outline: selected ? `2px solid ${TILE_SELECTED}` : 'none',
        outlineOffset: -2,
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => (press.current = { x: e.clientX, y: e.clientY, at: performance.now(), moved: false })}
      onPointerMove={(e) => {
        const p = press.current
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > HOLD_SLOP_PX) p.moved = true
      }}
      onClick={() => {
        const p = press.current
        press.current = null
        if (p && (p.moved || performance.now() - p.at >= HOLD_MS)) return
        useEditorStore.getState().select(tile.cameraId)
      }}
    >
      <span className="pointer-events-none absolute left-2 bottom-2 rounded bg-black/55 px-1.5 py-0.5 text-xs text-white">{name}</span>
    </button>
  )
}

/**
 * The camera view's status ("Rendering depth of field…", "Blur limited"), on the camera view's top left
 * corner, wherever the camera view is.
 */
function CameraStatus({ g }: { g: StageGeometry }) {
  const views = useSyncExternalStore(subscribeLiveViews, liveViews)
  const layout = useEditorStore((s) => s.viewLayout)
  const dof = useEditorStore((s) => s.depthOfField && !s.depthOfFieldUnavailable)
  const pending = useEditorStore((s) => s.dofPending)
  const limited = useEditorStore((s) => s.blurLimited)
  const camera = views?.css.camera ?? null
  const text = !dof || layout === 'editor' || !camera ? '' : pending ? 'Rendering depth of field…' : limited ? 'Blur limited' : ''
  if (!text || !camera) return null
  return (
    <div role="status" data-testid="camera-status" className="pointer-events-none absolute z-[7] rounded bg-black/60 px-2 py-1 text-xs text-white" style={{ left: camera.x + 8, top: Math.max(camera.y, g.bar) + 8 }}>
      {text}
    </div>
  )
}

/** The drawer's title: the node's name, or what it shows. */
function useEntryTitle(entry: Entry | null): string {
  const id = entry && entry.kind !== 'environment' ? entry.id : null
  const name = useDocumentStore((s) => (id !== null && Object.hasOwn(s.doc.nodes, id) ? s.doc.nodes[id]!.name : null))
  if (!entry) return ''
  if (entry.kind === 'environment') return 'Environment'
  return name ?? ''
}

/**
 * The app's screen (M3, the only one since Task 7): the scene fills the window (in the plan, with its overlay of symbols, handles and
 * labels); fixed over it only the scene pill (top left), the stage switch (top centre), the Plan/3D switch and the object list (top right), and a round Add button (bottom right) that opens the
 * stage's add ring, with the Fine and Snap bar beside it while an object is selected or walls are being drawn; press and hold opens the rings on the scene itself.
 * The settings drawer slides in from the right on selection (a bottom sheet in portrait), with today's inspector sections in one
 * column. Banners and modal dialogs are shown over the scene.
 */
export function StageShell(props: ShellProps) {
  useShortcuts()
  const win = useWindowSize()
  const g = stageGeometry(win.width, win.height)
  const twoRows = g.twoRows
  const stage = useEditorStore((s) => s.stage)
  const drawerState = useEditorStore((s) => s.drawer)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const entry = useDrawerEntry()
  // Whether the open ring is the Add button's (a ring opened by a hold is not).
  const addRingOpen = useEditorStore((s) => s.ring?.fromButton === true)
  const addButton = useRef<HTMLButtonElement>(null)
  const title = useEntryTitle(entry)
  const open = drawerState === 'open' && entry !== null
  const [sheet, setSheet] = useState<null | 'objects' | 'quality' | 'snap'>(null)
  const closeSheet = useCallback(() => setSheet(null), [])

  // The model file picker for the ring's "Import model": opened from the pick (a user gesture), the model placed where the ring was held.
  const picker = useRef<HTMLInputElement>(null)
  const importAt = useRef<Vec3 | null>(null)
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState<string | null>(null)
  const onImport = props.onImportModel ?? null
  const canImport = onImport !== null && !readOnly && !importing
  const importModel = useCallback((at: Vec3 | null) => {
    importAt.current = at
    picker.current?.click()
  }, [])
  const showQuality = useCallback(() => setSheet('quality'), [])
  const showSnap = useCallback(() => setSheet('snap'), [])
  // An open drawer with nothing left to show (the Environment drawer after a switch to Set, the active camera's after it was deleted) is
  // closed, so it does not pop open later on a selection made without opening it (the object ring's tools).
  const nothingToShow = entry === null
  useEffect(() => {
    if (nothingToShow && useEditorStore.getState().drawer === 'open') useEditorStore.getState().setDrawer('closed')
  }, [nothingToShow, drawerState])

  const area = (fromButton: boolean) => ringAreaFor(win, g, open, fromButton)
  // The plan fits a scene into what the top bar and an open drawer leave in view (the canvas fills the window).
  const coveredRight = open && g.mode === 'side' ? g.drawer.width : 0
  const coveredBottom = open && g.mode === 'sheet' ? g.drawer.height : 0
  useEffect(() => setPlanFitInsets({ top: g.bar, right: coveredRight, bottom: coveredBottom, left: 0 }), [g.bar, coveredRight, coveredBottom])
  // The camera grid fits the same visible scene area (ruling R6-3): below the top bar and clear of an open drawer.
  // With false colour on, its legend keeps above the bottom controls' row too (the Add button and the Fine and Snap bar, legend-clear design).
  useEffect(() => setCameraGridInsets({ top: g.bar, right: coveredRight, bottom: coveredBottom, left: 0, controls: BOTTOM_CONTROLS_ROW_PX }), [g.bar, coveredRight, coveredBottom])
  useEffect(() => () => setCameraGridInsets(null), [])
  const addRight = 16 + (open && g.mode === 'side' ? g.drawer.width : 0)
  const addBottom = 16 + (open && g.mode === 'sheet' ? g.drawer.height : 0)

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background" data-layout="stages">
      <main className="absolute inset-0">
        {props.viewport}
        <PlanOverlay visible={(editor) => planVisible(editor, g, open)} />
        <SideView visible={(editor) => planVisible(editor, g, open)} />
        <WallTool top={g.bar + (props.banner ? 52 : 8)} />
        <FrameGuides />
        <FalseColourLegend />
        <CameraViewOverlay />
        <CameraGrid />
        <CameraStatus g={g} />
        <InsetFrame />
        <CloseCameraView win={win} g={g} drawerOpen={open} />
      </main>

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 p-2" style={{ height: g.bar }}>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className="flex min-w-0 justify-start">
            <ScenePill sceneMenu={props.sceneMenu} saveIndicator={props.saveIndicator} />
          </div>
          {twoRows ? <span /> : <StageSwitch />}
          <div className="flex min-w-0 items-center justify-end gap-2">
            <OptionsMenu showQuality={showQuality} showSnap={showSnap} />
            <ViewSwitch />
            <div className={FLOATING}>
              <Button variant="ghost" className="rounded-full px-4" aria-expanded={sheet === 'objects'} onClick={() => setSheet(sheet === 'objects' ? null : 'objects')}>
                Objects
              </Button>
            </div>
          </div>
        </div>
        {twoRows && (
          <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <span />
            <StageSwitch />
            <span />
          </div>
        )}
      </header>

      {props.banner && (
        <div className="absolute inset-x-0 z-10 flex flex-wrap items-center gap-x-3 border-y border-border bg-accent px-3 py-2 text-sm shadow-md" style={{ top: g.bar }}>
          <span role="status">{props.banner}</span>
          {props.bannerAction}
        </div>
      )}

      {open ? (
        <Drawer mode={g.mode} rect={g.drawer} title={title} onTuck={() => useEditorStore.getState().setDrawer('closed')}>
          {entry.kind === 'environment' ? (
            <EnvironmentPanel bundled={props.bundledHdris ?? []} onImportHdri={props.onImportHdri ?? null} />
          ) : (
            <NodeSettings key={entry.id} id={entry.id} kindFirst={stage !== 'set'} />
          )}
        </Drawer>
      ) : (
        entry && <DrawerHandle mode={g.mode} top={g.bar + (win.height - g.bar) / 2} label={ENTRY_LABEL[entry.kind]} onOpen={() => useEditorStore.getState().setDrawer('open')} />
      )}

      <button
        ref={addButton}
        type="button"
        aria-label="Add"
        // The Camera stage's Add button opens no menu: it adds a camera at once (rings-add-only design, rule 3).
        aria-haspopup={stage === 'camera' ? undefined : 'menu'}
        aria-expanded={stage === 'camera' ? undefined : addRingOpen}
        className="fixed z-20 flex size-14 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-lg ring-4 ring-black/20 transition-[right,bottom] duration-200 hover:bg-accent focus-visible:ring-ring focus-visible:outline-none"
        style={{ right: addRight, bottom: addBottom }}
        onClick={(e) => {
          // The Camera stage adds only a camera: at once, with no ring of one; at the limit, the notice says why (rings-add-only design, rule 3).
          if (stage === 'camera') {
            const [camera] = addRingItems('camera')
            if (camera!.reason) return useEditorStore.getState().showNotice(camera!.reason)
            if (camera!.disabled) return
            return runRingItem(camera!.id, { floorPoint: useEditorStore.getState().addPoint, nodeId: null })
          }
          // Beside the button, not on it: up and to the left of it, clear of it, wherever the views are.
          const r = e.currentTarget.getBoundingClientRect()
          const count = addRingItems(stage, { canImport }).length
          const at = ringBesideButton(count, ringRadius(count), { x: r.left, y: r.top, width: r.width, height: r.height }, area(true))
          // A tap on the floor just before marks where the add goes (null: the usual placement).
          useEditorStore.getState().openRing({ kind: 'add', at, nodeId: null, floorPoint: useEditorStore.getState().addPoint, pointerId: null, fromButton: true })
        }}
      >
        <Plus size={28} strokeWidth={2.5} />
      </button>

      {/* Fine and Snap, beside the Add button while an object is selected or walls are being drawn (ruling R12). */}
      <TransformBar right={addRight} bottom={addBottom} windowWidth={win.width} />

      <StageRing area={area} canImport={canImport} importModel={importModel} showQuality={showQuality} showSnap={showSnap} addButton={addButton} />

      {/* The ring's "Import model" opens this picker; it is never shown (the e2e tests set files on it). */}
      <input
        ref={picker}
        type="file"
        accept=".glb,.gltf"
        aria-label="Import model"
        disabled={!canImport}
        className="hidden"
        onChange={(e) => {
          const input = e.currentTarget
          const file = input.files?.[0]
          input.value = '' // so picking the same file again still fires
          const at = importAt.current ?? undefined
          importAt.current = null
          if (!file || !onImport) return
          setImporting(true)
          setImportMessage(null)
          onImport(file, at)
            .then((r) => setImportMessage(r.ok ? null : r.message))
            .catch((err: unknown) => {
              console.error(err)
              setImportMessage('That file could not be read as a 3D model.')
            })
            .finally(() => setImporting(false))
        }}
      />
      {(importing || importMessage) && (
        // Above the bottom sheet while it is open, not over its fields (old minor D8).
        // While importing it holds no control, so taps go through it to the scene: the model can be in the scene before it goes.
        <div style={{ bottom: 16 + coveredBottom }} className={`fixed left-4 z-20 flex max-w-[min(28rem,70vw)] items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-md ${importing ? 'pointer-events-none' : ''}`}>
          {importing ? (
            <span role="status">Importing model…</span>
          ) : (
            <>
              <span role="alert" className="text-destructive">
                {importMessage}
              </span>
              <Button variant="ghost" onClick={() => setImportMessage(null)}>
                OK
              </Button>
            </>
          )}
        </div>
      )}

      {sheet === 'objects' && (
        <ObjectsSheet top={g.bar} onClose={closeSheet} />
      )}
      {sheet === 'snap' && (
        <Sheet label="Snap settings" place="centre" top={g.bar + 8} onClose={closeSheet}>
          <SnapControls />
        </Sheet>
      )}
      {sheet === 'quality' && (
        <Sheet label="Quality" place="centre" top={g.bar + 8} onClose={closeSheet}>
          <QualitySettings onChosen={closeSheet} />
        </Sheet>
      )}
      <DragReadout />
      <EditorNotice bottom={80 + coveredBottom} />
      <LiveAnnouncer />
      <HoldHint top={g.bar + (props.banner ? 52 : 8)} />
      {props.dialog}
    </div>
  )
}

/** Today's hierarchy in a sheet; choosing an object there selects it (which opens the drawer) and closes the sheet. */
function ObjectsSheet({ top, onClose }: { top: number; onClose(): void }) {
  return (
    <Sheet label="Objects" place="side" top={top} onClose={onClose}>
      <div
        onClick={(e) => {
          const t = e.target as Element
          if (t.closest('[role="treeitem"]') && !t.closest('button')) onClose()
        }}
      >
        <HierarchyPanel />
      </div>
    </Sheet>
  )
}
