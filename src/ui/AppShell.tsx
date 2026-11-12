import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button } from './components/ui/button'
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
      <header className="flex items-center px-3 py-1">
        <h1 className="text-base font-semibold">Light Studio</h1>
      </header>
      <Toolbar drawerButtons={drawerButtons} sceneMenu={props.sceneMenu} saveIndicator={props.saveIndicator} onImportModel={props.onImportModel} bundledHdris={props.bundledHdris} onImportHdri={props.onImportHdri} />
      <div className="relative flex min-h-0 flex-1">
        {/* Over the content, not in the flow: a notice that arrives after boot must not move the canvas. */}
        {props.banner && (
          <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 border-b border-border bg-accent px-3 py-2 text-sm shadow-md">
            <span role="status">{props.banner}</span>
            {props.bannerAction}
          </div>
        )}
        {!narrow && (
          <aside aria-label="Hierarchy panel" className="w-[260px] shrink-0 overflow-y-auto border-r border-border bg-card">
            <HierarchyPanel />
          </aside>
        )}
        <main className="min-w-0 flex-1">{viewport}</main>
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
