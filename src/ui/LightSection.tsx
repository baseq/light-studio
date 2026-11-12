import { useState } from 'react'
import { spotCandela } from '../core/light/photometry'
import { sunAnglesOf, sunRotation } from '../core/light/sunAngles'
import { updateNode } from '../core/scene/edit'
import type { LightNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { Button } from './components/ui/button'
import { SliderField } from './SliderField'

const KELVIN_PRESETS = [2700, 3200, 4300, 5600, 6500] as const
const MAX_OUTPUT = 200000

/** Angles read back from a quaternion carry float noise; four decimals is far finer than any control. */
const clean = (v: number): number => Math.round(v * 1e4) / 1e4

/** Commits one patch to the light in the active shot: the one document edit of a committed control. */
function commit(id: string, patch: Record<string, unknown>) {
  useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, patch))
}

/** The inspector controls of a light, by type. `node` is resolved for the active shot. */
export function LightSection({ node }: { node: LightNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const id = node.id
  const sun = node.lightType === 'sun'
  // The azimuth the user last set per light: a sun pointing straight down has no readable azimuth, and without
  // this the sun would swing to north when the elevation leaves 90. Not saved, not undoable.
  const [azimuths, setAzimuths] = useState<Record<string, number>>({})
  const read = sunAnglesOf(node.transform.rotation)
  const elevationDeg = read.elevationDeg
  const azimuthDeg = elevationDeg > 90 - 1e-6 ? (Object.hasOwn(azimuths, id) ? (azimuths[id] ?? 0) : 0) : read.azimuthDeg
  const setSunAngles = (elevation: number, azimuth: number) => {
    setAzimuths((m) => ({ ...m, [id]: azimuth }))
    commit(id, { transform: { ...node.transform, rotation: sunRotation(elevation, azimuth) } })
  }

  return (
    <div role="group" aria-label="Light" className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" aria-label="On" disabled={readOnly} checked={node.enabled} className="size-11" onChange={(e) => commit(id, { enabled: e.target.checked })} />
        On
      </label>
      <div className="flex flex-col gap-1">
        <SliderField label="Colour temperature" value={node.colorKelvin} min={2000} max={10000} step={50} unit="K" disabled={readOnly} onChange={(colorKelvin) => commit(id, { colorKelvin })} />
        <div className="flex flex-wrap gap-1">
          {KELVIN_PRESETS.map((k) => (
            <Button key={k} aria-label={`${k} K`} aria-pressed={node.colorKelvin === k} variant={node.colorKelvin === k ? 'active' : 'default'} disabled={readOnly} onClick={() => commit(id, { colorKelvin: k })}>
              {k}
            </Button>
          ))}
        </div>
      </div>
      <SliderField
        label={sun ? 'Illuminance (lux)' : 'Output (lumens)'}
        value={node.intensity}
        min={sun ? 0.01 : 1}
        max={MAX_OUTPUT}
        step={1}
        scale="log"
        disabled={readOnly}
        onChange={(intensity) => commit(id, { intensity })}
      />
      {node.lightType === 'spot' && (
        <>
          <SliderField label="Cone angle" value={node.coneDeg} min={2} max={160} step={1} unit="°" disabled={readOnly} onChange={(coneDeg) => commit(id, { coneDeg })} />
          <SliderField label="Edge softness" value={node.penumbra} min={0} max={1} step={0.01} disabled={readOnly} onChange={(penumbra) => commit(id, { penumbra })} />
          <div className="flex items-center justify-between text-sm">
            <span className="text-xs font-medium text-muted-foreground">Beam centre</span>
            <output aria-label="Beam centre" className="tabular-nums">
              {Number(spotCandela(node.intensity, node.coneDeg, node.penumbra).toPrecision(3))} cd
            </output>
          </div>
        </>
      )}
      {node.lightType === 'softbox' && (
        <>
          <SliderField label="Width" value={node.width} min={0.05} max={10} step={0.05} unit="m" disabled={readOnly} onChange={(width) => commit(id, { width })} />
          <SliderField label="Height" value={node.height} min={0.05} max={10} step={0.05} unit="m" disabled={readOnly} onChange={(height) => commit(id, { height })} />
          <p className="text-xs text-muted-foreground">Soft boxes do not cast shadows in this version.</p>
        </>
      )}
      {sun && (
        <>
          <SliderField label="Elevation" value={clean(elevationDeg)} min={0} max={90} step={1} unit="°" disabled={readOnly} onChange={(e) => setSunAngles(e, azimuthDeg)} />
          <SliderField label="Azimuth" value={clean(azimuthDeg)} min={0} max={360} step={1} unit="°" disabled={readOnly} onChange={(a) => setSunAngles(elevationDeg, a)} />
        </>
      )}
    </div>
  )
}
