import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { initQualitySettings } from '../engine/qualitySettings'
import { Button } from './components/ui/button'
import { CameraViewOverlay } from './CameraViewOverlay'
import { FalseColourLegend, FrameGuides } from './FrameGuides'
import { HierarchyPanel } from './HierarchyPanel'
import { InspectorPanel } from './InspectorPanel'
import type { BundledHdri } from './EnvironmentPanel'
import type { ImportHdriResult } from './importHdri'
import type { ImportResult } from './importModel'
import { Toolbar } from './Toolbar'
import { useShortcuts } from './useShortcuts'

const NARROW = '(max-width: 1023px)'

function useNarrow(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window.matchMedia !== 'function') return () => {}
      const mq = window.matchMedia(NARROW)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches,
  )
}

type Drawer = 'hierarchy' | 'inspector' | null

/** Toolbar on top, hierarchy left, viewport centre, inspector right. Below 1024 px the panels slide over. */
export function AppShell(props: {
  viewport: ReactNode
  sceneMenu?: ReactNode
  saveIndicator?: ReactNode
  /** Text for a notice shown under the toolbar. */
  banner?: string | null
  /** A control shown with the banner, such as Retry. */
  bannerAction?: ReactNode
  /** Imports a model file; null while no storage is available, which disables the control. */
  onImportModel?: ((file: File) => Promise<ImportResult>) | null
  /** The bundled HDRIs the environment panel offers. */
  bundledHdris?: BundledHdri[]
  /** Imports an HDRI file; null while no storage is available, which disables the control. */
  onImportHdri?: ((file: File) => Promise<ImportHdriResult>) | null
  /** Modal dialogs, rendered last. */
  dialog?: ReactNode
}) {
  const { viewport } = props
  // The device's quality setting, read before the viewport's first frame (its pixel ratio depends on it).
  useState(initQualitySettings)
  useShortcuts()
  const narrow = useNarrow()
  const [drawer, setDrawer] = useState<Drawer>(null)
  const open = narrow ? drawer : null

  const drawerButtons = narrow ? (
    <>
      <Button aria-label="Hierarchy" aria-pressed={drawer === 'hierarchy'} onClick={() => setDrawer(drawer === 'hierarchy' ? null : 'hierarchy')}>
        Hierarchy
      </Button>
      <Button aria-label="Inspector" aria-pressed={drawer === 'inspector'} onClick={() => setDrawer(drawer === 'inspector' ? null : 'inspector')}>
        Inspector
      </Button>
    </>
  ) : null

  return (
    <div className="flex h-dvh flex-col">
      {/* A fixed height, whatever the status shows: its text and Retry button must not change the layout below. */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 px-3">
        <h1 className="text-base font-semibold">Light Studio</h1>
        <div data-slot="save-indicator" className="flex items-center whitespace-nowrap">
          {props.saveIndicator}
        </div>
      </header>
      <Toolbar drawerButtons={drawerButtons} sceneMenu={props.sceneMenu} onImportModel={props.onImportModel} bundledHdris={props.bundledHdris} onImportHdri={props.onImportHdri} />
      <div className="relative flex min-h-0 flex-1">
        {!narrow && (
          <aside aria-label="Hierarchy panel" className="w-[260px] shrink-0 overflow-y-auto border-r border-border bg-card">
            <HierarchyPanel />
          </aside>
        )}
        <main className="relative min-w-0 flex-1">
          {viewport}
          <FrameGuides />
          <FalseColourLegend />
          <CameraViewOverlay />
          {/* Over the viewport only, never in the flow (a notice that arrives after boot must not move the canvas) and never over the side panels. */}
          {props.banner && (
            <div className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-x-3 border-b border-border bg-accent px-3 py-2 text-sm shadow-md">
              <span role="status">{props.banner}</span>
              {props.bannerAction}
            </div>
          )}
        </main>
        {!narrow && (
          <aside aria-label="Inspector panel" className="w-[300px] shrink-0 overflow-y-auto border-l border-border bg-card">
            <InspectorPanel />
          </aside>
        )}
        {open && (
          <aside
            aria-label={open === 'hierarchy' ? 'Hierarchy panel' : 'Inspector panel'}
            className={`absolute inset-y-0 z-10 w-[min(300px,85vw)] overflow-y-auto bg-card shadow-xl ${open === 'hierarchy' ? 'left-0 border-r' : 'right-0 border-l'} border-border`}
          >
            <div className="flex justify-end p-1">
              <Button aria-label="Close panel" variant="ghost" onClick={() => setDrawer(null)}>
                Close
              </Button>
            </div>
            {open === 'hierarchy' ? <HierarchyPanel /> : <InspectorPanel />}
          </aside>
        )}
      </div>
      {props.dialog}
    </div>
  )
}
