import { useState } from 'react'
import { createPortal } from 'react-dom'
import { BOUNDS_PRESETS, type BoundsPresetId } from '../core/scene/bounds'
import type { Bounds } from '../core/schema/types'
import { BoundsSliders } from './BoundsFields'
import { Button } from './components/ui/button'
import { Modal } from './Modal'

const DEFAULT_PRESET: BoundsPresetId = 'stage'

/**
 * "New scene" (M3 Task 5b): the size of the space, chosen from four presets (the sound stage first chosen), with its Width, Depth and
 * Height (metres) set from the preset and editable, each a slider and a number field. Create makes the scene with them (`onCreate`, once);
 * Cancel or Escape leaves the current scene. The fields edit no document.
 */
export function NewSceneDialog({ onCreate, onCancel }: { onCreate: (bounds: Bounds) => void; onCancel: () => void }) {
  const [bounds, setBounds] = useState<Bounds>(() => ({ ...BOUNDS_PRESETS.find((p) => p.id === DEFAULT_PRESET)!.bounds }))
  // The preset chosen is the one whose sizes the fields hold (none once they are edited to sizes of their own).
  const preset = BOUNDS_PRESETS.find((p) => p.bounds.width === bounds.width && p.bounds.depth === bounds.depth && p.bounds.height === bounds.height)?.id ?? null
  // At page level: the scene menu sits in the new layout's floating pill, whose blur would make a fixed dialog inside it the pill's size.
  return createPortal(
    <Modal title="New scene" onCancel={onCancel}>
      <div className="flex flex-col gap-3">
        <div role="radiogroup" aria-label="Size" className="grid grid-cols-2 gap-1">
          {BOUNDS_PRESETS.map((p) => {
            const on = preset === p.id
            return (
              <Button
                key={p.id}
                role="radio"
                aria-checked={on}
                variant={on ? 'active' : 'default'}
                className="h-auto min-h-11 flex-col items-start py-1"
                onClick={() => setBounds({ ...p.bounds })}
              >
                <span>{p.label}</span>
                <span className="text-xs opacity-70">{`${p.bounds.width} × ${p.bounds.depth} × ${p.bounds.height} m`}</span>
              </Button>
            )
          })}
        </div>
        <BoundsSliders
          value={bounds}
          name={(d) => d[0]!.toUpperCase() + d.slice(1)}
          gestures={false}
          onChange={(d, v) => setBounds((b) => ({ ...b, [d]: v }))}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="active" onClick={() => onCreate({ ...bounds })}>
            Create
          </Button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}
