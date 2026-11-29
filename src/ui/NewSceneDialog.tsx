import { useId, useState } from 'react'
import { BOUNDS_PRESETS, type BoundsPresetId } from '../core/scene/bounds'
import type { Bounds } from '../core/schema/types'
import { BoundsSliders } from './BoundsFields'
import { Button, buttonVariants } from './components/ui/button'
import { cn } from './lib/utils'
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
  const labelId = useId()
  const groupName = useId()
  const preset = BOUNDS_PRESETS.find((p) => p.bounds.width === bounds.width && p.bounds.depth === bounds.depth && p.bounds.height === bounds.height)?.id ?? null
  return (
    <Modal title="New scene" onCancel={onCancel}>
      <div className="flex flex-col gap-3">
        {/* Native radios, so the arrow keys move between the sizes; each 44 px tall, its whole box the input's target (review M5). */}
        <div role="radiogroup" aria-labelledby={labelId} className="flex flex-col gap-1">
          <span id={labelId} className="text-xs font-medium text-muted-foreground">
            Size
          </span>
          <div className="grid grid-cols-2 gap-1">
            {BOUNDS_PRESETS.map((p) => {
              const on = preset === p.id
              return (
                <label
                  key={p.id}
                  className={cn(buttonVariants({ variant: on ? 'active' : 'default' }), 'relative h-auto cursor-pointer flex-col items-start py-1 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring')}
                >
                  <input type="radio" name={groupName} value={p.id} checked={on} onChange={() => setBounds({ ...p.bounds })} className="absolute inset-0 m-0 size-full cursor-pointer opacity-0" />
                  <span>{p.label}</span>
                  <span className="text-xs opacity-70">{`${p.bounds.width} × ${p.bounds.depth} × ${p.bounds.height} m`}</span>
                </label>
              )
            })}
          </div>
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
    </Modal>
  )
}
