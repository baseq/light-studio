import { cameraEv100, shutterSeconds } from '../core/optics/exposure'
import { circleOfConfusion, focusLimitsM, horizontalFovDeg, hyperfocalM, minFocusM, verticalFovDeg } from '../core/optics/lens'
import { SENSOR_PRESETS } from '../core/optics/sensors'
import { F_NUMBER_STOPS, ISO_STOPS, stepStop } from '../core/optics/stops'
import { updateNode } from '../core/scene/edit'
import type { CameraNode, FrameGuide, SensorPreset } from '../core/schema/types'
import { parseFiniteNumber } from '../core/validate'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { makeCameraActive, setCameraFromView } from './actions'
import { Button } from './components/ui/button'
import { NumberField } from './NumberField'
import { SliderField } from './SliderField'

const FOCAL_PRESETS = [18, 24, 35, 50, 85, 135] as const
const SHUTTER_PRESETS = [45, 90, 172.8, 180, 360] as const
const FRAME_RATE_PRESETS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60] as const
const SENSOR_LABELS: Record<SensorPreset, string> = { 'full-frame': 'Full frame', 'super-35': 'Super 35', 'micro-four-thirds': 'Micro Four Thirds', custom: 'Custom' }
const GUIDE_LABELS: Record<FrameGuide, string> = { gate: 'Whole gate', '16:9': '16:9', '1.85:1': '1.85:1', '2.39:1': '2.39:1', '4:3': '4:3' }

const FOCAL = { min: 8, max: 400 }
const FOCUS = { min: 0.1, max: 1000 }
const APERTURE = { min: F_NUMBER_STOPS[0] as number, max: F_NUMBER_STOPS[F_NUMBER_STOPS.length - 1] as number }
const ISO = { min: ISO_STOPS[0] as number, max: ISO_STOPS[ISO_STOPS.length - 1] as number }
const SHUTTER = { min: 1, max: 360 }
const FRAME_RATE = { min: 1, max: 120 }
const SENSOR_SIDE = { min: 4, max: 70 }
const ND = { min: 0, max: 10 }

const selectClass = 'h-11 rounded-md border border-input bg-background px-2 text-sm'

/** Commits one patch to the camera in the active shot: the one document edit of a committed control. */
function commit(id: string, patch: Record<string, unknown>) {
  useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, patch))
}

/** A parser that accepts a typed number only inside `min`..`max`, exactly as typed. */
const inRange = (min: number, max: number) => (text: string) => {
  const n = parseFiniteNumber(text)
  return n === null || n < min || n > max ? null : n
}

/** Metres to three significant figures: "2.74 m", "31 m". */
const metres = (v: number): string => `${Number(v.toPrecision(3))} m`

/** The exposure time as a speed: "1/48 s", or "1.0 s" from one second up. */
export function shutterSpeedText(seconds: number): string {
  return seconds >= 1 ? `${seconds.toFixed(1)} s` : `1/${Math.round(1 / seconds)} s`
}

function Field({ title, children, help }: { title: string; children: React.ReactNode; help?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {children}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  )
}

function ReadOut({ title, value }: { title: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <output aria-label={title} className="text-right tabular-nums">
        {value}
      </output>
    </div>
  )
}

/** A value of a standard series with a button each side to step it a third of a stop, and a field that takes any value in range. */
function SeriesField(props: { label: string; value: number; series: readonly number[]; min: number; max: number; stepDown: string; stepUp: string; disabled: boolean; onChange(v: number): void }) {
  const { label, value, series, min, max, disabled } = props
  return (
    <div className="flex items-center gap-1">
      <Button aria-label={props.stepDown} disabled={disabled || value <= min} onClick={() => props.onChange(stepStop(series, value, -1))}>
        -
      </Button>
      <div className="min-w-0 flex-1">
        <NumberField label={label} value={value} parse={inRange(min, max)} disabled={disabled} onCommit={props.onChange} />
      </div>
      <Button aria-label={props.stepUp} disabled={disabled || value >= max} onClick={() => props.onChange(stepStop(series, value, 1))}>
        +
      </Button>
    </div>
  )
}

/** The inspector controls of a camera: sensor, lens, exposure, frame guide and the camera's actions. `node` is resolved for the active shot. */
export function CameraSection({ node }: { node: CameraNode }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const isActive = useDocumentStore((s) => s.doc.activeCameraId === node.id)
  const id = node.id
  const { sensorWidth, sensorHeight, focalLength, fNumber, focusDistance, iso, shutterAngle, frameRate, ndStops } = node
  const minFocus = Math.max(FOCUS.min, minFocusM(focalLength))
  const coc = circleOfConfusion(sensorWidth, sensorHeight)
  const limits = focusLimitsM(focalLength, fNumber, coc, focusDistance)
  const seconds = shutterSeconds(shutterAngle, frameRate)

  // A longer lens focuses no closer than its minimum: raising the focal length past the focus distance raises the focus with it, in the same edit.
  const setFocalLength = (f: number) => commit(id, minFocusM(f) > focusDistance ? { focalLength: f, focusDistance: Math.max(FOCUS.min, minFocusM(f)) } : { focalLength: f })

  return (
    <div role="group" aria-label="Camera" className="flex flex-col gap-3">
      <Field title="Sensor (mm)">
        <select aria-label="Sensor" disabled={readOnly} className={selectClass} value={node.sensorPreset} onChange={(e) => commit(id, { sensorPreset: e.target.value })}>
          {(Object.keys(SENSOR_LABELS) as SensorPreset[]).map((p) => (
            <option key={p} value={p}>
              {p === 'custom' ? SENSOR_LABELS[p] : `${SENSOR_LABELS[p]} (${SENSOR_PRESETS[p].width} x ${SENSOR_PRESETS[p].height} mm)`}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-1">
          <NumberField label="Sensor width" value={sensorWidth} parse={inRange(SENSOR_SIDE.min, SENSOR_SIDE.max)} disabled={readOnly} onCommit={(sensorWidth) => commit(id, { sensorWidth })} />
          <NumberField label="Sensor height" value={sensorHeight} parse={inRange(SENSOR_SIDE.min, SENSOR_SIDE.max)} disabled={readOnly} onCommit={(sensorHeight) => commit(id, { sensorHeight })} />
        </div>
      </Field>

      <Field title="Focal length (mm)">
        <SliderField label="Focal length" value={focalLength} min={FOCAL.min} max={FOCAL.max} step={1} unit="mm" scale="log" disabled={readOnly} onChange={setFocalLength} />
        <div className="flex flex-wrap gap-1">
          {FOCAL_PRESETS.map((f) => (
            <Button key={f} aria-label={`${f} mm`} aria-pressed={focalLength === f} variant={focalLength === f ? 'active' : 'default'} disabled={readOnly} onClick={() => setFocalLength(f)}>
              {f}
            </Button>
          ))}
        </div>
      </Field>

      <Field title="Aperture (f-number)">
        <SeriesField label="Aperture" value={fNumber} series={F_NUMBER_STOPS} min={APERTURE.min} max={APERTURE.max} stepDown="Wider aperture" stepUp="Narrower aperture" disabled={readOnly} onChange={(fNumber) => commit(id, { fNumber })} />
      </Field>

      <Field title="Focus distance (m)" help="Measured from the camera's position.">
        <SliderField label="Focus distance" value={focusDistance} min={minFocus} max={FOCUS.max} step={0.01} unit="m" scale="log" disabled={readOnly} onChange={(focusDistance) => commit(id, { focusDistance })} />
      </Field>

      <div className="flex flex-col gap-1">
        <ReadOut title="Field of view" value={`${horizontalFovDeg(sensorWidth, focalLength).toFixed(1)}° horizontal, ${verticalFovDeg(sensorHeight, focalLength).toFixed(1)}° vertical`} />
        <ReadOut title="Hyperfocal" value={metres(hyperfocalM(focalLength, fNumber, coc))} />
        <ReadOut title="In focus" value={`from ${metres(limits.nearM)} to ${Number.isFinite(limits.farM) ? metres(limits.farM) : 'infinity'}`} />
      </div>

      <Field title="ISO">
        <SeriesField label="ISO" value={iso} series={ISO_STOPS} min={ISO.min} max={ISO.max} stepDown="Lower ISO" stepUp="Higher ISO" disabled={readOnly} onChange={(iso) => commit(id, { iso })} />
      </Field>

      <Field title="Shutter angle (deg)">
        <div className="flex items-center gap-2">
          <div className="w-28 shrink-0">
            <NumberField label="Shutter angle" unit="°" value={shutterAngle} parse={inRange(SHUTTER.min, SHUTTER.max)} disabled={readOnly} onCommit={(shutterAngle) => commit(id, { shutterAngle })} />
          </div>
          <output aria-label="Shutter speed" className="text-sm tabular-nums">
            {shutterSpeedText(seconds)}
          </output>
        </div>
        <div className="flex flex-wrap gap-1">
          {SHUTTER_PRESETS.map((a) => (
            <Button key={a} aria-label={`Shutter ${a}°`} aria-pressed={shutterAngle === a} variant={shutterAngle === a ? 'active' : 'default'} disabled={readOnly} onClick={() => commit(id, { shutterAngle: a })}>
              {a}
            </Button>
          ))}
        </div>
      </Field>

      <Field title="Frame rate (fps)">
        <div className="w-28">
          <NumberField label="Frame rate" unit="fps" value={frameRate} parse={inRange(FRAME_RATE.min, FRAME_RATE.max)} disabled={readOnly} onCommit={(frameRate) => commit(id, { frameRate })} />
        </div>
        <div className="flex flex-wrap gap-1">
          {FRAME_RATE_PRESETS.map((r) => (
            <Button key={r} aria-label={`${r} fps`} aria-pressed={frameRate === r} variant={frameRate === r ? 'active' : 'default'} disabled={readOnly} onClick={() => commit(id, { frameRate: r })}>
              {r}
            </Button>
          ))}
        </div>
      </Field>

      <Field title="ND (stops)">
        <SliderField label="ND" value={ndStops} min={ND.min} max={ND.max} step={1 / 3} disabled={readOnly} onChange={(ndStops) => commit(id, { ndStops })} />
      </Field>

      <ReadOut title="EV at ISO 100" value={cameraEv100(fNumber, seconds, iso, ndStops).toFixed(1)} />

      <Field title="Frame guide">
        <select aria-label="Frame guide" disabled={readOnly} className={selectClass} value={node.frameGuide} onChange={(e) => commit(id, { frameGuide: e.target.value })}>
          {(Object.keys(GUIDE_LABELS) as FrameGuide[]).map((g) => (
            <option key={g} value={g}>
              {GUIDE_LABELS[g]}
            </option>
          ))}
        </select>
      </Field>

      <div className="flex flex-wrap gap-2">
        <Button disabled={readOnly || isActive} onClick={() => makeCameraActive(id)}>
          Make active
        </Button>
        <Button disabled={readOnly} onClick={() => setCameraFromView(id, node.transform)}>
          Set from view
        </Button>
        <Button aria-describedby="look-through-help" disabled={readOnly} onClick={() => makeCameraActive(id)}>
          Look through
        </Button>
        <span id="look-through-help" className="sr-only">
          Makes this the active camera
        </span>
      </div>
    </div>
  )
}
