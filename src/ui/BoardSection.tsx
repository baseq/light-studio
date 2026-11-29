import { BOARD_SURFACES, FRAME_MATERIALS, frameTransmission, PANEL_SIZES } from '../core/scene/modifiers'
import { updateNode } from '../core/scene/edit'
import type { BoardNode, FrameNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { Button } from './components/ui/button'
import { TargetFields } from './TargetFields'

/** One document edit (one undo step) to the board, in the active shot. */
const commit = (id: string, patch: Record<string, unknown>) => useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, patch))

/** A row of buttons, one per choice, the chosen one pressed: each a 44 px target. */
function Choices<T extends string>({ title, options, value, disabled, onChoose }: { title: string; options: readonly { id: T; label: string }[]; value: T; disabled: boolean; onChoose: (v: T) => void }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <Button key={o.id} aria-pressed={value === o.id} variant={value === o.id ? 'active' : 'default'} disabled={disabled} onClick={() => value !== o.id && onChoose(o.id)}>
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

/**
 * A bounce board's or diffusion frame's own settings (M3 Task 5c): its size (in feet) and its surface (a board) or material (a frame, with
 * what it lets through), and where it is aimed (TargetFields). Dragging the target in the plan, or its height in the side view, also aims it.
 */
export function BoardSection({ node }: { node: BoardNode | FrameNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const id = node.id
  return (
    <div className="flex flex-col gap-3">
      <Choices title="Size" options={PANEL_SIZES} value={node.size} disabled={readOnly} onChoose={(size) => commit(id, { size })} />
      {node.kind === 'board' ? (
        <>
          <Choices title="Surface" options={BOARD_SURFACES} value={node.surface} disabled={readOnly} onChoose={(surface) => commit(id, { surface })} />
          {node.surface === 'black' && <p className="text-xs text-muted-foreground">A flag cuts light: it casts shadows, and bounces almost none.</p>}
        </>
      ) : (
        <>
          <Choices title="Material" options={FRAME_MATERIALS} value={node.material} disabled={readOnly} onChoose={(material) => commit(id, { material })} />
          <p className="text-xs text-muted-foreground">{`Lets through ${Math.round(frameTransmission(node.material) * 100)}% of the light, spread as a soft source the frame’s size`}</p>
        </>
      )}
      <TargetFields node={node} disabled={readOnly} />
    </div>
  )
}
