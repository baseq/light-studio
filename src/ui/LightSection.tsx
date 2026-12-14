import { useEffect, useRef, useState } from 'react'
import { gelOutputFactor, GELS, gelSwatchHex, gelTransmission, type Gel, type GelId } from '../core/light/gels'
import { fNumberFor, fStopLabel, meterLux, stopsLabel } from '../core/light/meter'
import { MAX_SHADOW_CASTERS, spotCandela } from '../core/light/photometry'
import { emitterOf } from '../core/light/emitter'
import { sunAnglesOfPosition, sunPositionFor } from '../core/light/sunAngles'
import { updateNode } from '../core/scene/edit'
import { resolveNode } from '../core/scene/resolve'
import { rotateVector } from '../core/scene/aim'
import { parentToWorld, parentVectorToWorld } from '../core/scene/world'
import { shutterSeconds } from '../core/optics/exposure'
import { MODIFIER_LAMPS, type CameraNode, type LightNode } from '../core/schema/types'
import { viewCameraOf } from '../core/view/viewCamera'
import { cappedShadowMapSize } from '../core/view/quality'
import { otherShadowCasterCount, useShadowCasterIds } from '../engine/shadowCasters'
import { pointShadowMapSize } from '../engine/shadows'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot, liveShotId } from '../store/resolvedNode'
import { ColourField } from './ColourField'
import { ModifierSection } from './ModifierSection'
import { Button } from './components/ui/button'
import { announce } from './announcer'
import { SliderField } from './SliderField'

const KELVIN_PRESETS = [2700, 3200, 4300, 5600, 6500] as const
const MAX_OUTPUT = 200000
const SHADOW_QUALITIES = [
  { label: 'Low', size: 512 },
  { label: 'Medium', size: 1024 },
  { label: 'High', size: 2048 },
  { label: 'Very high', size: 4096 },
] as const
export const SHADOW_LIMIT_MESSAGE = 'Only four lights can cast shadows at once. Turn shadows off on another light first.'

/**
 * Shadow controls of a sun, spot or point light. Which lights cast is decided by `shadowCasterIds`, as the renderer does: a light that is
 * over the limit shows as off, and turning one on while four others cast is refused.
 */
function ShadowControls({ node, readOnly }: { node: LightNode; readOnly: boolean }) {
  const casting = useShadowCasterIds()
  const shotId = useEditorStore((s) => s.activeShotId)
  const refusedFifth = useDocumentStore((s) => otherShadowCasterCount(s.doc, shotId, node.id) >= MAX_SHADOW_CASTERS)
  // A light that is off, hidden, or over the limit does not cast; one that is merely switched off keeps its own setting.
  const counted = node.enabled && node.visible
  const on = node.castShadow && (casting.includes(node.id) || !counted)
  const refused = !on && refusedFifth
  // The quality tier may draw the map smaller than chosen (src/core/view/quality.ts); a point light halves it on top, per cube face, at
  // every tier (so 4096 chosen is 1024 per face at High and at Medium alike). Said only while the light casts.
  const tier = useEditorStore((s) => s.qualityTier)
  const point = node.lightType === 'point'
  const drawn = (size: number) => (point ? pointShadowMapSize(size) : size)
  const capped = drawn(cappedShadowMapSize(tier, node.shadowMapSize))
  const cappedNote = on && capped < drawn(node.shadowMapSize)
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label="Cast shadows"
          disabled={readOnly}
          checked={on}
          className="size-11"
          onChange={(e) => {
            if (e.target.checked && refused) return
            commit(node.id, { castShadow: e.target.checked })
          }}
        />
        Cast shadows
      </label>
      {refused && <p role="status" className="text-xs text-muted-foreground">{SHADOW_LIMIT_MESSAGE}</p>}
      <div role="group" aria-label="Shadow quality" className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Shadow quality</span>
        <div className="flex flex-wrap gap-1">
          {SHADOW_QUALITIES.map(({ label, size }) => (
            <Button key={size} aria-label={label} aria-pressed={node.shadowMapSize === size} variant={node.shadowMapSize === size ? 'active' : 'default'} disabled={readOnly} onClick={() => commit(node.id, { shadowMapSize: size })}>
              {label}
            </Button>
          ))}
        </div>
        {cappedNote && (
          <p className="text-xs text-muted-foreground">
            Drawn at {capped} px{point ? ' per face' : ''} at {tier === 'medium' ? 'Medium' : 'Low'} quality
          </p>
        )}
        {node.lightType === 'point' && <p className="text-xs text-muted-foreground">Point lights use smaller shadow maps: they render six directions.</p>}
      </div>
    </div>
  )
}

/** Setting a sun's angles keeps its distance from the origin, but moves one closer than this out to it (metres). */
const MIN_SUN_DISTANCE = 1
/** The highest elevation the inspector sets: just short of overhead, so the sun's position still carries its azimuth. */
const MAX_SUN_ELEVATION = 89.99

/** Angles read back from a position carry float noise; four decimals is far finer than any control. */
const clean = (v: number): number => Math.round(v * 1e4) / 1e4

/** Commits one patch to the light in the active shot: the one document edit of a committed control. */
function commit(id: string, patch: Record<string, unknown>) {
  useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, patch))
}

/**
 * Each light's last custom gel colour this session, so choosing "Custom colour…" again brings it back (white the first time). Written only by
 * the gel controls' event handlers, never during render. Never cleared: node ids are random, so an entry cannot reach another scene's light.
 */
const lastCustomGel = new Map<string, string>()
const CUSTOM = 'custom'
const NONE = 'none'
const CORRECTION = GELS.filter((g) => 'mired' in g)
const COLOURS = GELS.filter((g) => 'color' in g)

/**
 * The gel on a light: None, a gel from the catalogue, or a custom colour (picked with a colour input), with a swatch of its colour and how
 * much of the light it lets through. Each choice, and each pick of a colour, is one edit through `commit`.
 */
function GelControls({ node, readOnly }: { node: LightNode; readOnly: boolean }) {
  const { id, gel } = node
  const value = gel.kind === 'named' ? gel.id : gel.kind
  const swatch = gelSwatchHex(node.colorKelvin, gel)
  const choose = (v: string) => {
    // Leaving a custom colour: remember it for this light, so choosing Custom again brings it back.
    if (gel.kind === 'custom') lastCustomGel.set(id, gel.color)
    const next: Gel = v === NONE ? { kind: 'none' } : v === CUSTOM ? { kind: 'custom', color: lastCustomGel.get(id) ?? '#ffffff' } : { kind: 'named', id: v as GelId }
    commit(id, { gel: next })
  }
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">Gel</span>
      <div className="flex items-center gap-2">
        <select aria-label="Gel" disabled={readOnly} className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm" value={value} onChange={(e) => choose(e.target.value)}>
          <option value={NONE}>None</option>
          <optgroup label="Colour correction">
            {CORRECTION.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Colour">
            {COLOURS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </optgroup>
          <option value={CUSTOM}>Custom colour…</option>
        </select>
        {swatch && <span data-testid="gel-swatch" aria-hidden className="size-11 shrink-0 rounded-md border border-input" style={{ backgroundColor: swatch }} />}
      </div>
      {gel.kind === 'custom' && (
        <label className="flex items-center gap-2 text-sm">
          <ColourField label="Gel colour" value={gel.color} disabled={readOnly} onCommit={(color) => {
              lastCustomGel.set(id, color)
              commit(id, { gel: { kind: 'custom', color } })
            }} />
          Gel colour
        </label>
      )}
      {gel.kind !== 'none' && <p className="text-xs text-muted-foreground">Lets through {Math.round(gelTransmission(gel) * 100)}% of the light</p>}
    </div>
  )
}

const STOP_STEPS = [
  { stops: -1, label: '−1' },
  { stops: -1 / 3, label: '−⅓' },
  { stops: 1 / 3, label: '+⅓' },
  { stops: 1, label: '+1' },
] as const

/**
 * The output range a light's slider and stop buttons hold it to: the usual range, widened to take in the light's own output (a lamp above it,
 * from a preset or an older scene, is never lowered by a step up, nor raised by a step down).
 */
const outputRange = (intensity: number, min: number) => ({ lo: Math.min(min, intensity), hi: Math.max(MAX_OUTPUT, intensity) })

/**
 * Output up or down by stops (brightness-in-stops rule 1), held to the slider's range, rounded to 3 significant figures (at most 0.007 of a stop; no long tails such as
 * 999.9999999 lm); a step down never brightens (a light at 0 lm stays off: old minor D3). Nothing
 * is committed when it would not change.
 */
function StopButtons({ node, min, readOnly }: { node: LightNode; min: number; readOnly: boolean }) {
  const step = (stops: number) => {
    const { lo, hi } = outputRange(node.intensity, min)
    const raw = Math.min(hi, Math.max(lo, Number((node.intensity * 2 ** stops).toPrecision(3))))
    const next = stops < 0 ? Math.min(node.intensity, raw) : raw
    if (next !== node.intensity) commit(node.id, { intensity: next })
  }
  return (
    <div role="group" aria-label="Output in stops" className="flex gap-1">
      {STOP_STEPS.map(({ stops, label }) => (
        <Button key={label} aria-label={`${label} stop`} disabled={readOnly} className="flex-1" onClick={() => step(stops)}>
          {label}
        </Button>
      ))}
    </div>
  )
}

const shutterText = (t: number) => (t < 1 ? `1/${Math.round(1 / t)} s` : `${Number(t.toPrecision(3))} s`)
const ndText = (nd: number) => (nd > 0 ? `${Number(nd.toPrecision(3))} stops ND` : 'no ND')

/**
 * What an incident meter at the light's target reads from this light alone (brightness-in-stops rule 3): its lux, and the f-stop for the
 * camera the camera view shows, with that camera's settings named. Only for a light that is on and aimed, or a sun.
 */
/** How long the reading must hold still before it is read out (ms): a drag is read once, at its end. */
const READING_SETTLE_MS = 700

/**
 * The reading at the target, read out once it has held still for `READING_SETTLE_MS` (old minor E6): the output itself is not a live
 * region, which would announce every step of a slider drag. A light newly selected is not read out (its reading did not change).
 */
function SpokenReading({ id, text }: { id: string; text: string }) {
  const last = useRef({ id, text })
  useEffect(() => {
    const before = last.current
    last.current = { id, text }
    if (before.id !== id || before.text === text) return
    const timer = setTimeout(() => announce(`At target: ${text}`), READING_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [id, text])
  return (
    <output aria-label="At target" aria-live="off" className="tabular-nums">
      {text}
    </output>
  )
}

function TargetReading({ node }: { node: LightNode }) {
  const shotId = useEditorStore((s) => s.activeShotId)
  const selectedId = useEditorStore((s) => s.selectedId)
  const doc = useDocumentStore((s) => s.doc)
  const sun = node.lightType === 'sun'
  if (!node.enabled || (!sun && node.target === null)) return null
  const shot = liveShotId(doc, shotId)
  const position = parentToWorld(doc, shot, node.parentId, node.transform.position)
  const target = node.target ? parentToWorld(doc, shot, node.parentId, node.target) : { x: 0, y: 0, z: 0 }
  const toward = { x: target.x - position.x, y: target.y - position.y, z: target.z - position.z }
  const len = Math.hypot(toward.x, toward.y, toward.z) || 1
  const lux = meterLux(
    {
      id: node.id,
      lightType: node.lightType,
      position,
      direction: { x: toward.x / len, y: toward.y / len, z: toward.z / len },
      // The lamp's own +X: a soft box's face turns with the lamp about its axis.
      xAxis: parentVectorToWorld(doc, shot, node.parentId, rotateVector(node.transform.rotation, { x: 1, y: 0, z: 0 })),
      intensity: node.intensity,
      colorKelvin: node.colorKelvin,
      gel: node.gel,
      coneDeg: node.coneDeg,
      penumbra: node.penumbra,
      width: node.width,
      height: node.height,
      modifier: node.modifier,
    },
    target,
  )
  const cameraId = viewCameraOf(doc, shot, selectedId)
  const camera = cameraId ? (resolveNode(doc, shot, cameraId) as CameraNode) : null
  const t = camera ? shutterSeconds(camera.shutterAngle, camera.frameRate) : 0
  const n = camera ? fNumberFor(lux, camera.iso, t, camera.ndStops) : null
  const help = camera ? `For ${camera.name}: ISO ${Math.round(camera.iso)}, ${shutterText(t)}, ${ndText(camera.ndStops)}.` : 'Add a camera to read an f-stop.'
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between text-sm">
        <span className="text-xs font-medium text-muted-foreground">At target</span>
        <SpokenReading id={node.id} text={`${Number(lux.toPrecision(3))} lux${n !== null ? ` · ${fStopLabel(n)}` : ''}`} />
      </div>
      <p className="text-xs text-muted-foreground">{help} This light alone, no bounce.</p>
    </div>
  )
}

/** The inspector controls of a light, by type. `node` is resolved for the active shot. */
export function LightSection({ node }: { node: LightNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const id = node.id
  const sun = node.lightType === 'sun'
  // The Output slider's top: the usual range's, or the light's own output when above it (a lamp from a preset or an older scene), so the
  // slider never lowers it. Held at the highest seen for this light while shown: a drag down from above does not move its top under the thumb.
  const [top, setTop] = useState({ id, hi: Math.max(MAX_OUTPUT, node.intensity) })
  if (top.id !== id || node.intensity > top.hi) setTop({ id, hi: Math.max(top.id === id ? top.hi : MAX_OUTPUT, node.intensity) })
  const outputTop = top.id === id ? Math.max(top.hi, node.intensity) : Math.max(MAX_OUTPUT, node.intensity)
  // A sun shines from its position toward the origin: the angles are read from where it is, and written by moving it.
  const { position } = node.transform
  const { elevationDeg, azimuthDeg } = sunAnglesOfPosition(position)
  const setSunAngles = (elevation: number, azimuth: number) => {
    const distance = Math.max(MIN_SUN_DISTANCE, Math.hypot(position.x, position.y, position.z))
    // Never onto the vertical axis, where the position would lose the azimuth (a sun read there by a gizmo move writes 89.99).
    const e = Math.min(elevation, MAX_SUN_ELEVATION)
    commit(id, { transform: { ...node.transform, position: sunPositionFor(e, azimuth, distance) } })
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
      <GelControls node={node} readOnly={readOnly} />
      <SliderField
        label={sun ? 'Illuminance (lux)' : 'Output (lumens)'}
        value={node.intensity}
        min={sun ? 0.01 : 1}
        max={outputTop}
        step={1}
        scale="log"
        disabled={readOnly}
        dragNote={(from, now) => stopsLabel(Math.log2(now / from))}
        onChange={(intensity) => commit(id, { intensity })}
      />
      <StopButtons node={node} min={sun ? 0.01 : 1} readOnly={readOnly} />
      <TargetReading node={node} />
      {node.lightType !== 'panel' && <ShadowControls node={node} readOnly={readOnly} />}
      {/* A lamp shining as a spot: a bare Fresnel or monolight. With a soft box on, its cone and edge are kept but not used (hidden). */}
      {emitterOf(node).kind === 'spot' && (
        <>
          <SliderField label="Cone angle" value={node.coneDeg} min={2} max={160} step={1} unit="°" disabled={readOnly} onChange={(coneDeg) => commit(id, { coneDeg })} />
          <SliderField label="Edge softness" value={node.penumbra} min={0} max={1} step={0.01} disabled={readOnly} onChange={(penumbra) => commit(id, { penumbra })} />
          <div className="flex items-center justify-between text-sm">
            <span className="text-xs font-medium text-muted-foreground">Beam centre</span>
            <output aria-label="Beam centre" className="tabular-nums">
              {Number((spotCandela(node.intensity, node.coneDeg, node.penumbra) * gelOutputFactor(node.colorKelvin, node.gel)).toPrecision(3))} cd
            </output>
          </div>
        </>
      )}
      {MODIFIER_LAMPS.includes(node.lightType) && <ModifierSection key={id} node={node} readOnly={readOnly} />}
      {node.lightType === 'panel' && (
        <>
          <SliderField label="Width" value={node.width} min={0.05} max={10} step={0.05} unit="m" disabled={readOnly} onChange={(width) => commit(id, { width })} />
          <SliderField label="Height" value={node.height} min={0.05} max={10} step={0.05} unit="m" disabled={readOnly} onChange={(height) => commit(id, { height })} />
          <p className="text-xs text-muted-foreground">Panels do not cast shadows in this version.</p>
        </>
      )}
      {sun && (
        <>
          <SliderField label="Elevation" value={clean(elevationDeg)} min={-90} max={MAX_SUN_ELEVATION} step={1} unit="°" disabled={readOnly} onChange={(e) => setSunAngles(e, azimuthDeg)} />
          <SliderField label="Azimuth" value={clean(azimuthDeg)} min={0} max={360} step={1} unit="°" disabled={readOnly} onChange={(a) => setSunAngles(elevationDeg, a)} />
          <p className="text-xs text-muted-foreground">The sun shines from where it is placed toward the centre of the grid.</p>
        </>
      )}
    </div>
  )
}
