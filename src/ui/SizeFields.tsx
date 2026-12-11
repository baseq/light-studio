import { setTransform } from '../core/scene/edit'
import { hasSize, keepBottom, propLocalBox, scaleForSize, sizeOf, type LocalBox } from '../core/scene/size'
import { parseFiniteNumber } from '../core/validate'
import type { ModelNode, PropNode, Vec3 } from '../core/schema/types'
import { useModelStatus } from '../engine/assets/modelStatus'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { metresShown, NumberField } from './NumberField'

type Axis = 'x' | 'y' | 'z'
/** Width, Depth, Height: the object's own X, Z and Y (size-in-metres design, rule 1). */
const FIELDS: readonly { label: string; axis: Axis }[] = [
  { label: 'Width', axis: 'x' },
  { label: 'Depth', axis: 'z' },
  { label: 'Height', axis: 'y' },
]

/** Why a typed size was refused (UX review m10): none at all, or smaller than the least scale. */
const sizeRefused = (typed: number | null, kept: string): string | null =>
  typed === null ? null : typed <= 0 ? `A size must be more than 0 m · kept ${kept} m` : `Too small · kept ${kept} m`

/**
 * A prop's or model's size in metres (size-in-metres design): its local box times its scale. A typed size sets the scale on that axis and
 * moves the object straight up or down so its lowest point stays where it was (rule 2), in one undo step. A plane has no depth; a model's
 * size is known once its file has loaded (a dash, disabled, until then, and for a file with nothing to measure).
 */
export function SizeFields({ node, shownScale, disabled }: { node: PropNode | ModelNode; shownScale?: Vec3; disabled: boolean }) {
  const status = useModelStatus(node.id)
  const loaded = status?.state === 'ready' && hasSize(status.box) ? status.box : null
  const box: LocalBox | null = node.kind === 'prop' ? propLocalBox(node.shape) : loaded
  const t = node.transform
  // Shown as a drag has it while one runs (live-fields design, rule 1); a typed size starts from the saved `t`.
  const size = box ? sizeOf(box, shownScale ?? t.scale) : null
  const commit = (axis: Axis, metresTyped: number) => {
    if (!box) return
    const s = scaleForSize(box, axis, metresTyped)
    if (s === null) return
    const shot = activeShot()
    useDocumentStore.getState().apply((d) => setTransform(d, shot, node.id, keepBottom(d, shot, node.parentId, t, { ...t, scale: { ...t.scale, [axis]: s } }, box)))
  }
  const shown = FIELDS.filter((f) => !box || box.max[f.axis] - box.min[f.axis] > 0)
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">Size (m)</span>
      <div className="grid grid-cols-3 gap-1">
        {shown.map((f) =>
          size ? (
            <div key={f.axis} className="flex flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground" aria-hidden="true">
                {f.label}
              </span>
              <NumberField label={f.label} value={size[f.axis]} parse={(text) => { const n = parseFiniteNumber(text); return n !== null && scaleForSize(box!, f.axis, n) !== null ? n : null }} format={metresShown} refusedNote={sizeRefused} disabled={disabled} onCommit={(v) => commit(f.axis, v)} />
            </div>
          ) : (
            <div key={f.axis} className="flex flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground" aria-hidden="true">
                {f.label}
              </span>
              <input aria-label={f.label} value="-" disabled readOnly className="h-11 min-w-0 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-40" />
            </div>
          ),
        )}
      </div>
    </div>
  )
}
