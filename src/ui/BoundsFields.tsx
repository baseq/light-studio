import { useState } from 'react'
import { BOUNDS_DIMENSIONS, BOUNDS_LIMITS, type BoundsDimension } from '../core/scene/bounds'
import { setBounds } from '../core/scene/edit'
import type { Bounds } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { SliderField } from './SliderField'

/** The bounds fields' step (metres). */
const BOUNDS_STEP = 0.1

const TITLES: Record<BoundsDimension, string> = { width: 'Width', depth: 'Depth', height: 'Height' }

/**
 * Width, depth and height of a scene's bounds (metres), each a slider and a number field over the limits, labelled. `name` names the
 * controls (`<name>(dimension)` for the slider, `... value` for the number field). A typed size outside the limits is held to them.
 * `gestures` false: the sliders edit no document (the New scene dialog).
 */
export function BoundsSliders({ value, name, disabled, gestures = true, onChange }: { value: Bounds; name: (d: BoundsDimension) => string; disabled?: boolean; gestures?: boolean; onChange: (d: BoundsDimension, v: number) => void }) {
  return (
    <div className="flex flex-col gap-1">
      {BOUNDS_DIMENSIONS.map((d) => (
        <div key={d} className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-sm text-muted-foreground" aria-hidden="true">
            {TITLES[d]}
          </span>
          <div className="min-w-0 flex-1">
            <SliderField label={name(d)} value={value[d]} min={BOUNDS_LIMITS[d].min} max={BOUNDS_LIMITS[d].max} step={BOUNDS_STEP} unit="m" exactTyped clampTyped caption={false} disabled={disabled} gestures={gestures} onChange={(v) => onChange(d, v)} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** What a change of the bounds was raised to, and the bounds it left (the line shows while those are the scene's bounds). */
type Raised = { bounds: Bounds; upTo: number }

/**
 * The scene's "Boundaries" (M3 Task 5b): its width, depth and height. Each change is one undo step (a slider drag too). A size below what
 * the scene's content needs (`minBoundsFor`) is raised to that, and a muted line says "Contains objects up to N m".
 */
export function BoundariesGroup() {
  const bounds = useDocumentStore((s) => s.doc.bounds)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const [raised, setRaised] = useState<Raised | null>(null)
  const change = (d: BoundsDimension, v: number) => {
    let up: number | undefined
    const store = useDocumentStore.getState()
    store.apply((doc) => {
      up = setBounds(doc, { [d]: v })[d]
    })
    setRaised(up === undefined ? null : { bounds: useDocumentStore.getState().doc.bounds, upTo: up })
  }
  return (
    <div role="group" aria-label="Boundaries" className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">Boundaries</span>
      <BoundsSliders value={bounds} name={(d) => `Boundary ${d}`} disabled={readOnly} onChange={change} />
      {raised && raised.bounds === bounds && <p className="text-xs text-muted-foreground">{`Contains objects up to ${raised.upTo} m`}</p>}
    </div>
  )
}
