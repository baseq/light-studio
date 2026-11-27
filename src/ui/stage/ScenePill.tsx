import { Redo2, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useDocumentStore } from '../../store/documentStore'
import { Button } from '../components/ui/button'
import { FLOATING } from './StageSwitch'

/** Top left: the scene name (today's scene menu: new, open, rename, delete, the layout toggle), Undo, Redo and the save status. */
export function ScenePill({ sceneMenu, saveIndicator }: { sceneMenu?: ReactNode; saveIndicator?: ReactNode }) {
  const canUndo = useDocumentStore((s) => s.canUndo)
  const canRedo = useDocumentStore((s) => s.canRedo)
  const readOnly = useDocumentStore((s) => s.readOnly)
  return (
    <div role="group" aria-label="Scene" className={FLOATING}>
      <div data-slot="scene-menu" className="flex min-h-11 w-40 shrink-0 items-center [&>div>button]:rounded-full">
        {sceneMenu}
      </div>
      <Button aria-label="Undo" variant="ghost" className="rounded-full" disabled={readOnly || !canUndo} onClick={() => useDocumentStore.getState().undo()}>
        <Undo2 size={18} />
      </Button>
      <Button aria-label="Redo" variant="ghost" className="rounded-full" disabled={readOnly || !canRedo} onClick={() => useDocumentStore.getState().redo()}>
        <Redo2 size={18} />
      </Button>
      {saveIndicator && (
        <div data-slot="save-indicator" className="flex items-center whitespace-nowrap pr-3 pl-1">
          {saveIndicator}
        </div>
      )}
    </div>
  )
}
