import { BOARD_SURFACES, FRAME_MATERIALS, frameTransmission, PANEL_SIZES } from '../core/scene/modifiers'
import { setTarget, updateNode } from '../core/scene/edit'
import type { BoardNode, FrameNode, Vec3 } from '../core/schema/types'
import { parseFiniteNumber } from '../core/validate'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { aimAhead } from './actions'
import { Button } from './components/ui/button'
import { NumberField } from './NumberField'

const AXES = ['x', 'y', 'z'] as const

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
 * what it lets through), and where it is aimed. A free board offers Aim (a target 3 m
 * ahead, as the ring's Aim gives); an aimed one shows its target as numbers (metres, in its parent's space), each edit one undo step that
 * turns the board to face it. Dragging the target in the plan, or its height in the side view, does the same.
 */
export function BoardSection({ node }: { node: BoardNode | FrameNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const id = node.id
  const target = node.target
  const setAxis = (i: number, v: number) => {
    if (!target) return
    const next: Vec3 = { ...target, [AXES[i] as 'x']: v }
    useDocumentStore.getState().apply((d) => setTarget(d, activeShot(), id, next))
  }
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
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Target (m)</span>
        {target ? (
          <div className="grid grid-cols-3 gap-1">
            {AXES.map((a, i) => (
              <NumberField key={a} label={`Target ${a.toUpperCase()}`} value={target[a]} parse={parseFiniteNumber} disabled={readOnly} onCommit={(v) => setAxis(i, v)} />
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button disabled={readOnly} onClick={() => aimAhead(id)}>
              Aim
            </Button>
            <span className="text-xs text-muted-foreground">Free: turned by its rotation</span>
          </div>
        )}
      </div>
    </div>
  )
}
