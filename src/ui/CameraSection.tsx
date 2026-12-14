import { cameraEv100, shutterSeconds } from '../core/optics/exposure'
import { useState } from 'react'
import { formatEv, formatExposureOffset, formatInFocus, formatMetres, formatShutterSpeed } from '../core/optics/format'
import { circleOfConfusion, focusLimitsM, horizontalFovDeg, hyperfocalM, minFocusM, verticalFovDeg } from '../core/optics/lens'
import { SENSOR_PRESETS } from '../core/optics/sensors'
import { F_NUMBER_STOPS, ISO_STOPS, stepStop } from '../core/optics/stops'
import { updateNode } from '../core/scene/edit'
import { NODE_FIELD_SCHEMAS } from '../core/schema/types'
import type { CameraNode, FrameGuide, SensorPreset } from '../core/schema/types'
import { parseFiniteNumber } from '../core/validate'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot } from '../store/resolvedNode'
import { focusOnTarget, lookThrough, makeCameraActive, setCameraFromView } from './actions'
import { autoCameraIso, copyCameraToViewer } from './cameraExposure'
import { Button } from './components/ui/button'
import { NumberField } from './NumberField'
import { SliderField } from './SliderField'

const FOCAL_PRESETS = [18, 24, 35, 50, 85, 135] as const
const SHUTTER_PRESETS = [45, 90, 172.8, 180, 360] as const
const FRAME_RATE_PRESETS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60] as const
const SENSOR_LABELS: Record<SensorPreset, string> = { 'full-frame': 'Full frame', 'super-35': 'Super 35', 'micro-four-thirds': 'Micro Four Thirds', custom: 'Custom' }
const GUIDE_LABELS: Record<FrameGuide, string> = { gate: 'Whole gate', '16:9': '16:9', '1.85:1': '1.85:1', '2.39:1': '2.39:1', '4:3': '4:3' }

/** The camera view's frame-guide overlays beside the delivery frame, with their setters (editor state: not saved, not undoable). */
const OVERLAYS = [
  ['actionSafe', 'setActionSafe', 'Action safe'],
  ['titleSafe', 'setTitleSafe', 'Title safe'],
  ['centreCross', 'setCentreCross', 'Centre cross'],
] as const

/**
 * Action safe, Title safe and Centre cross: toggles named by their text, under the frame guide (the Camera ring's
 * "Frame guides" opens this drawer). Disabled, and shown off, without a camera view, where they would show nothing.
 */
function FrameOverlays() {
  const noCameraView = useEditorStore((s) => s.viewLayout === 'editor')
  const on = [useEditorStore((s) => s.actionSafe), useEditorStore((s) => s.titleSafe), useEditorStore((s) => s.centreCross)]
  return (
    <div role="group" aria-label="Frame overlays" className="flex flex-wrap gap-2">
      {OVERLAYS.map(([key, setter, text], i) => (
        <Button
          key={key}
          aria-pressed={on[i]! && !noCameraView}
          variant={on[i] && !noCameraView ? 'active' : 'default'}
          disabled={noCameraView}
          onClick={() => useEditorStore.getState()[setter](!on[i])}
        >
          {text}
        </Button>
      ))}
    </div>
  )
}

/** The range a camera field accepts, read from the schema so the controls and the document cannot disagree. */
function rangeOf(field: { minValue: number | null; maxValue: number | null }): { min: number; max: number } {
  return { min: field.minValue as number, max: field.maxValue as number }
}
const CAMERA_FIELDS = NODE_FIELD_SCHEMAS.camera
const FOCAL = rangeOf(CAMERA_FIELDS.focalLength)
const FOCUS = rangeOf(CAMERA_FIELDS.focusDistance)
const APERTURE = rangeOf(CAMERA_FIELDS.fNumber)
const ISO = rangeOf(CAMERA_FIELDS.iso)
const SHUTTER = rangeOf(CAMERA_FIELDS.shutterAngle)
const FRAME_RATE = rangeOf(CAMERA_FIELDS.frameRate)
const SENSOR_WIDTH = rangeOf(CAMERA_FIELDS.sensorWidth)
const SENSOR_HEIGHT = rangeOf(CAMERA_FIELDS.sensorHeight)
const ND = rangeOf(CAMERA_FIELDS.ndStops)

/** ISO as shown: a whole number (Auto sets a real third-stop value; one typed or from an older scene may be in between). */
const wholeNumber = (n: number): string => String(Math.round(n))

const selectClass = 'h-11 rounded-md border border-input bg-background px-2 text-sm'

/** Commits one patch to the camera in the active shot: the one document edit of a committed control. */
function commit(id: string, patch: Partial<CameraNode>) {
  useDocumentStore.getState().apply((d) => updateNode(d, activeShot(), id, patch))
}

/** A parser that accepts a typed number only inside `min`..`max`, exactly as typed. */
const inRange = (min: number, max: number) => (text: string) => {
  const n = parseFiniteNumber(text)
  return n === null || n < min || n > max ? null : n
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
function SeriesField(props: { label: string; value: number; series: readonly number[]; min: number; max: number; stepDown: string; stepUp: string; disabled: boolean; format?: (n: number) => string; onChange(v: number): void }) {
  const { label, value, series, min, max, disabled } = props
  return (
    <div className="flex items-center gap-1">
      <Button aria-label={props.stepDown} disabled={disabled || value <= min} onClick={() => props.onChange(stepStop(series, value, -1))}>
        -
      </Button>
      <div className="min-w-0 flex-1">
        <NumberField label={label} value={value} parse={inRange(min, max)} limits={{ min, max }} format={props.format} disabled={disabled} onCommit={props.onChange} />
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
  const reading = useEditorStore((s) => (s.cameraReading?.cameraId === id ? s.cameraReading : null))
  const note = useEditorStore((s) => (s.cameraNote?.cameraId === id ? s.cameraNote.text : null))
  const [busy, setBusy] = useState(false)
  const auto = () => {
    setBusy(true)
    useEditorStore.setState({ cameraNote: null })
    void autoCameraIso(id).finally(() => setBusy(false))
  }

  // A longer lens focuses no closer than its minimum: raising the focal length past the focus distance raises the focus with it, in the same edit.
  const setFocalLength = (f: number) => commit(id, minFocusM(f) > focusDistance ? { focalLength: f, focusDistance: Math.max(FOCUS.min, minFocusM(f)) } : { focalLength: f })

  return (
    <div role="group" aria-label="Camera" className="flex flex-col gap-3">
      <Field title="Sensor (mm)">
        <select aria-label="Sensor" disabled={readOnly} className={selectClass} value={node.sensorPreset} onChange={(e) => commit(id, { sensorPreset: e.target.value as SensorPreset })}>
          {(Object.keys(SENSOR_LABELS) as SensorPreset[]).map((p) => (
            <option key={p} value={p}>
              {p === 'custom' ? SENSOR_LABELS[p] : `${SENSOR_LABELS[p]} (${SENSOR_PRESETS[p].width} x ${SENSOR_PRESETS[p].height} mm)`}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-1">
          <NumberField label="Sensor width" value={sensorWidth} parse={inRange(SENSOR_WIDTH.min, SENSOR_WIDTH.max)} limits={{ min: SENSOR_WIDTH.min, max: SENSOR_WIDTH.max }} noteUnit="mm" disabled={readOnly} onCommit={(sensorWidth) => commit(id, { sensorWidth })} />
          <NumberField label="Sensor height" value={sensorHeight} parse={inRange(SENSOR_HEIGHT.min, SENSOR_HEIGHT.max)} limits={{ min: SENSOR_HEIGHT.min, max: SENSOR_HEIGHT.max }} noteUnit="mm" disabled={readOnly} onCommit={(sensorHeight) => commit(id, { sensorHeight })} />
        </div>
      </Field>

      <Field title="Focal length (mm)">
        <SliderField label="Focal length" value={focalLength} min={FOCAL.min} max={FOCAL.max} step={1} unit="mm" scale="log" caption={false} disabled={readOnly} onChange={setFocalLength} />
        <div className="flex flex-wrap gap-1">
          {FOCAL_PRESETS.map((f) => (
            <Button key={f} aria-label={`${f} mm`} aria-pressed={focalLength === f} variant={focalLength === f ? 'active' : 'default'} disabled={readOnly} onClick={() => setFocalLength(f)}>
              {f}
            </Button>
          ))}
        </div>
      </Field>

      <Field title="Focus distance (m)" help="Measured from the camera's position, along the way it looks: Focus on target sets it to the target's distance along that axis.">
        <SliderField label="Focus distance" value={focusDistance} min={minFocus} max={FOCUS.max} step={0.01} unit="m" scale="log" caption={false} disabled={readOnly} onChange={(focusDistance) => commit(id, { focusDistance })} />
        {/* The focus does not follow the target (spec 7.6): this sets it once, to the target's distance along the lens's axis. */}
        <div>
          <Button aria-describedby={`focus-target-help-${id}`} disabled={readOnly || node.target === null} onClick={() => focusOnTarget(id)}>
            Focus on target
          </Button>
          <span id={`focus-target-help-${id}`} className="sr-only">
            {node.target === null ? 'This camera has no target: aim it first' : "Sets the focus distance to the target's distance along the lens's axis"}
          </span>
        </div>
      </Field>

      <div className="flex flex-col gap-1">
        <ReadOut title="Field of view" value={`${horizontalFovDeg(sensorWidth, focalLength).toFixed(1)}° horizontal, ${verticalFovDeg(sensorHeight, focalLength).toFixed(1)}° vertical`} />
        <ReadOut title="Hyperfocal" value={formatMetres(hyperfocalM(focalLength, fNumber, coc))} />
        <ReadOut title="In focus" value={formatInFocus(limits.nearM, limits.farM)} />
      </div>

      <div role="group" aria-labelledby={`camera-exposure-${id}`} className="flex flex-col gap-3 border-t border-border pt-3">
        <span id={`camera-exposure-${id}`} className="text-sm font-medium">
          Camera exposure
        </span>
        <Field title="Aperture (f-number)">
          <SeriesField label="Aperture" value={fNumber} series={F_NUMBER_STOPS} min={APERTURE.min} max={APERTURE.max} stepDown="Wider aperture" stepUp="Narrower aperture" disabled={readOnly} onChange={(fNumber) => commit(id, { fNumber })} />
        </Field>

        <Field title="Shutter angle (deg)">
          <div className="flex items-center gap-2">
            <div className="w-28 shrink-0">
              <NumberField label="Shutter angle" unit="°" value={shutterAngle} parse={inRange(SHUTTER.min, SHUTTER.max)} limits={{ min: SHUTTER.min, max: SHUTTER.max }} disabled={readOnly} onCommit={(shutterAngle) => commit(id, { shutterAngle })} />
            </div>
            <output aria-label="Shutter speed" className="text-sm tabular-nums">
              {formatShutterSpeed(seconds)}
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
            <NumberField label="Frame rate" unit="fps" value={frameRate} parse={inRange(FRAME_RATE.min, FRAME_RATE.max)} limits={{ min: FRAME_RATE.min, max: FRAME_RATE.max }} disabled={readOnly} onCommit={(frameRate) => commit(id, { frameRate })} />
          </div>
          <div className="flex flex-wrap gap-1">
            {FRAME_RATE_PRESETS.map((r) => (
              <Button key={r} aria-label={`${r} fps`} aria-pressed={frameRate === r} variant={frameRate === r ? 'active' : 'default'} disabled={readOnly} onClick={() => commit(id, { frameRate: r })}>
                {r}
              </Button>
            ))}
          </div>
        </Field>

        <Field title="ISO">
          {/* Auto sets a real third-stop ISO (live-fields design, rule 3); the field shows it as a whole number. */}
          <SeriesField label="ISO" value={iso} series={ISO_STOPS} min={ISO.min} max={ISO.max} stepDown="Lower ISO" stepUp="Higher ISO" format={wholeNumber} disabled={readOnly} onChange={(iso) => commit(id, { iso })} />
        </Field>

        <Field title="ND (stops)">
          <SliderField label="ND" value={ndStops} min={ND.min} max={ND.max} step={1 / 3} exactTyped caption={false} disabled={readOnly} onChange={(ndStops) => commit(id, { ndStops })} />
        </Field>

        <div className="flex flex-col gap-1">
          <ReadOut title="EV at ISO 100" value={formatEv(cameraEv100(fNumber, seconds, iso, ndStops))} />
          <ReadOut title="Exposure" value={reading ? formatExposureOffset(reading.stops) : '–'} />
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap gap-2">
            <Button aria-describedby={`auto-help-${id}`} disabled={readOnly || busy} onClick={auto}>
              Auto ISO
            </Button>
            <Button disabled={readOnly} onClick={() => copyCameraToViewer(id)}>
              Copy to viewer
            </Button>
          </div>
          {/* Right under the buttons, so a note is seen where it was asked for; it only adds height below them. */}
          <p role="status" aria-label="Camera exposure note" className="text-sm break-words">
            {busy ? 'Metering…' : (note ?? '')}
          </p>
          <p id={`auto-help-${id}`} className="text-xs text-muted-foreground">
            Auto ISO meters this camera&apos;s view once and sets the real ISO that lands its average nearest 18% grey (within a sixth of a stop). It averages the surfaces and sky image in
            frame; empty space does not count. Copy to viewer gives the editor view this exposure.
          </p>
        </div>
      </div>

      <Field title="Frame guide">
        <select aria-label="Frame guide" disabled={readOnly} className={selectClass} value={node.frameGuide} onChange={(e) => commit(id, { frameGuide: e.target.value as FrameGuide })}>
          {(Object.keys(GUIDE_LABELS) as FrameGuide[]).map((g) => (
            <option key={g} value={g}>
              {GUIDE_LABELS[g]}
            </option>
          ))}
        </select>
      </Field>
      <FrameOverlays />

      <div className="flex flex-wrap gap-2">
        <Button disabled={readOnly || isActive} onClick={() => makeCameraActive(id)}>
          Make active
        </Button>
        <Button disabled={readOnly} onClick={() => setCameraFromView(id, node.transform)}>
          Set from view
        </Button>
        <Button aria-describedby="look-through-help" disabled={readOnly} onClick={() => lookThrough(id)}>
          Look through
        </Button>
        <span id="look-through-help" className="sr-only">
          Makes this the active camera and shows its view
        </span>
      </div>
    </div>
  )
}
