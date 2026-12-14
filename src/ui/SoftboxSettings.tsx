import type { ReactNode } from 'react'
import { stopsLabel } from '../core/light/meter'
import { apparentSizeDeg, GRID_DEGS, INTERIOR_EFFICIENCY, resizeSoftbox, softboxDefaultsFor, softboxOutputFactor, type Softbox, type SoftboxInterior, type SoftboxShape } from '../core/light/modifiers/softbox'
import { distanceToTarget, MIN_SUBJECT_DISTANCE_M, tiltOf } from '../core/scene/lampPosition'
import type { LightNode } from '../core/schema/types'
import { setLampDistance, setLampTilt, setModifier } from './actions'
import { Button } from './components/ui/button'
import { SliderField } from './SliderField'

const SHAPES: readonly { shape: SoftboxShape; label: string }[] = [
  { shape: 'rectangle', label: 'Rectangle' },
  { shape: 'square', label: 'Square' },
  { shape: 'octagon', label: 'Octagonal' },
  { shape: 'strip', label: 'Strip' },
  { shape: 'parabolic', label: 'Parabolic' },
]

const INTERIORS: readonly { interior: SoftboxInterior; label: string }[] = [
  { interior: 'silver', label: 'Silver' },
  { interior: 'white', label: 'White' },
]

/** The farthest Distance to subject the slider offers (metres); the scene's bounds may hold the lamp closer. */
const MAX_SUBJECT_DISTANCE_M = 30

/** A ratio (0–1) shown as a percentage, to a tenth. */
const percent = (v: number) => Number((v * 100).toFixed(1))
/** Angles and distances read back from a position carry float noise; four decimals is far finer than any control. */
const clean = (v: number) => Math.round(v * 1e4) / 1e4
const metres = (n: number) => String(Number(n.toFixed(2)))

/** A titled group of settings. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="flex flex-col gap-1 border-t border-border pt-2">
      <span className="text-xs font-semibold">{title}</span>
      {children}
    </div>
  )
}

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange(on: boolean): void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" aria-label={label} disabled={disabled} checked={checked} className="size-11" onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

function ReadOut({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <output aria-label={label} className="tabular-nums">
        {children}
      </output>
    </div>
  )
}

/**
 * The soft box's settings (light modifiers design, "Settings (UX)"), in the spec's order: Shape, Dimensions, Diffusion, Interior, Light
 * control, Position, then the read-outs. `node` is the lamp as seen in the active shot and `box` its soft box. Every control writes through
 * the modifier actions (src/ui/actions.ts) in the active shot; a slider previews live and its drag is one undo step. Distance to subject and
 * Tilt move the lamp, not the box.
 */
export function SoftboxSettings({ node, box, readOnly }: { node: LightNode; box: Softbox; readOnly: boolean }) {
  const id = node.id
  const set = (patch: Partial<Softbox>) => setModifier(id, patch)
  const distance = distanceToTarget(node)
  const factor = softboxOutputFactor(box)
  return (
    <div role="group" aria-label="Soft box settings" className="flex flex-col gap-2">
      <Group title="Shape">
        <div className="flex flex-wrap gap-1">
          {SHAPES.map(({ shape, label }) => (
            <Button
              key={shape}
              aria-label={label}
              aria-pressed={box.shape === shape}
              variant={box.shape === shape ? 'active' : 'default'}
              disabled={readOnly}
              onClick={() => {
                if (box.shape === shape) return
                const { widthCm, heightCm, depthCm } = softboxDefaultsFor(shape)
                set({ shape, widthCm, heightCm, depthCm })
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </Group>
      <Group title="Dimensions">
        <SliderField label="Width (cm)" value={box.widthCm} min={20} max={200} step={1} unit="cm" disabled={readOnly} onChange={(widthCm) => setModifier(id, (b) => resizeSoftbox(b, { widthCm }))} />
        <SliderField label="Height (cm)" value={box.heightCm} min={20} max={200} step={1} unit="cm" disabled={readOnly} onChange={(heightCm) => setModifier(id, (b) => resizeSoftbox(b, { heightCm }))} />
        <SliderField label="Depth (cm)" value={box.depthCm} min={10} max={100} step={1} unit="cm" disabled={readOnly} onChange={(depthCm) => set({ depthCm })} />
        {/* A square is locked 1:1 while it is square (see resizeSoftbox): shown on, and not offered. */}
        <Toggle label="Keep aspect ratio" checked={box.keepAspect || box.shape === 'square'} disabled={readOnly || box.shape === 'square'} onChange={(keepAspect) => set({ keepAspect })} />
        <Toggle label="Show box in picture" checked={box.showBody} disabled={readOnly} onChange={(showBody) => set({ showBody })} />
      </Group>
      <Group title="Diffusion">
        <Toggle label="Front diffusion" checked={box.frontDiffusion} disabled={readOnly} onChange={(frontDiffusion) => set({ frontDiffusion })} />
        <Toggle label="Inner diffusion" checked={box.innerDiffusion} disabled={readOnly} onChange={(innerDiffusion) => set({ innerDiffusion })} />
        <SliderField label="Diffusion strength" value={percent(box.diffusionStrength)} min={0} max={100} step={1} unit="%" disabled={readOnly} onChange={(v) => set({ diffusionStrength: v / 100 })} />
      </Group>
      <Group title="Interior">
        <div className="flex flex-wrap gap-1">
          {INTERIORS.map(({ interior, label }) => (
            <Button
              key={interior}
              aria-label={label}
              aria-pressed={box.interior === interior}
              variant={box.interior === interior ? 'active' : 'default'}
              disabled={readOnly}
              onClick={() => {
                // Picking an interior sets its reflective efficiency; the slider then fine-tunes it.
                if (box.interior !== interior) set({ interior, reflectiveEfficiency: INTERIOR_EFFICIENCY[interior] })
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <SliderField label="Reflective efficiency" value={percent(box.reflectiveEfficiency)} min={0} max={100} step={1} unit="%" disabled={readOnly} onChange={(v) => set({ reflectiveEfficiency: v / 100 })} />
      </Group>
      <Group title="Light control">
        <Toggle label="Honeycomb grid" checked={box.grid} disabled={readOnly} onChange={(grid) => set({ grid })} />
        <div role="group" aria-label="Grid angle" className="flex flex-wrap gap-1">
          {GRID_DEGS.map((deg) => (
            <Button key={deg} aria-label={`${deg}°`} aria-pressed={box.gridDeg === deg} variant={box.gridDeg === deg ? 'active' : 'default'} disabled={readOnly || !box.grid} onClick={() => set({ gridDeg: deg })}>
              {deg}°
            </Button>
          ))}
        </div>
        <SliderField label="Spill control" value={percent(box.spillControl)} min={0} max={100} step={1} unit="%" disabled={readOnly || !box.grid} onChange={(v) => set({ spillControl: v / 100 })} />
      </Group>
      <Group title="Position">
        <SliderField
          label="Distance to subject"
          value={distance === null ? MIN_SUBJECT_DISTANCE_M : clean(distance)}
          min={MIN_SUBJECT_DISTANCE_M}
          max={MAX_SUBJECT_DISTANCE_M}
          step={0.01}
          unit="m"
          format={metres}
          clampTyped="max"
          disabled={readOnly || distance === null}
          onChange={(m) => setLampDistance(id, m)}
        />
        {distance === null && <p className="text-xs text-muted-foreground">Aim the lamp at a subject to set its distance.</p>}
        <SliderField label="Rotation" value={clean(box.rollDeg)} min={0} max={360} step={1} unit="°" disabled={readOnly} onChange={(rollDeg) => set({ rollDeg })} />
        <SliderField label="Tilt" value={clean(tiltOf(node))} min={-90} max={90} step={1} unit="°" disabled={readOnly} onChange={(deg) => setLampTilt(id, deg)} />
      </Group>
      <ReadOut label="Light leaving the box">
        {Number((node.intensity * factor).toPrecision(3))} lm · {stopsLabel(Math.log2(factor))}
      </ReadOut>
      <ReadOut label="Apparent size at subject">{distance === null ? '—' : `${Math.round(apparentSizeDeg(box, distance))}°`}</ReadOut>
    </div>
  )
}
