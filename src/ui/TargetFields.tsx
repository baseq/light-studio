import { setTarget, type TargetedNode } from '../core/scene/edit'
import type { Vec3 } from '../core/schema/types'
import { parseFiniteNumber } from '../core/validate'
import { useDocumentStore } from '../store/documentStore'
import { activeShot, useActiveShot } from '../store/resolvedNode'
import { aimAhead, releaseAim } from './actions'
import { aimedAtName } from './aimLock'
import { Button } from './components/ui/button'
import { NumberField } from './NumberField'

const AXES = ['x', 'y', 'z'] as const

/**
 * Where an aimable node (a light other than the sun, a camera, a board or a frame) is aimed, in its drawer. A free one offers Aim (a target
 * 3 m ahead, as the ring's Aim gives); an aimed one shows its target as numbers (metres, in its parent's space), each edit one undo step
 * that turns the node to face it. `node` is resolved for the active shot.
 */
export function TargetFields({ node, disabled }: { node: TargetedNode; disabled: boolean }) {
  const id = node.id
  const target = node.target
  // What it is aimed at (aim-lock design, rule 10): read again whenever the document changes.
  const shot = useActiveShot()
  const aimedAt = useDocumentStore((s) => (target ? aimedAtName(s.doc, shot, id) : null))
  const setAxis = (i: number, v: number) => {
    if (!target) return
    const next: Vec3 = { ...target, [AXES[i] as 'x']: v }
    useDocumentStore.getState().apply((d) => setTarget(d, activeShot(), id, next))
  }
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">Target (m)</span>
      {target ? (
        <>
          <div className="grid grid-cols-3 gap-1">
            {AXES.map((a, i) => (
              <NumberField key={a} label={`Target ${a.toUpperCase()}`} value={target[a]} parse={parseFiniteNumber} disabled={disabled} onCommit={(v) => setAxis(i, v)} />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Button disabled={disabled} onClick={() => releaseAim(id)}>
              Release aim
            </Button>
            <span className="text-xs text-muted-foreground">{aimedAt ? `Aimed at ${aimedAt}` : 'Aimed at a point'}</span>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <Button disabled={disabled} onClick={() => aimAhead(id)}>
            Aim
          </Button>
          <span className="text-xs text-muted-foreground">Free: turned by its rotation</span>
        </div>
      )}
    </div>
  )
}
