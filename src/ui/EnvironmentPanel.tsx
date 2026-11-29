import { useState } from 'react'
import { evForAverageLuminance, MAX_EV, MIN_EV } from '../core/optics/exposure'
import { setEnvironment } from '../core/scene/edit'
import { samePlain } from '../core/scene/viewerExposure'
import type { Environment, EnvironmentSource } from '../core/schema/types'
import { useEnvironmentClipped, useEnvironmentStatus } from '../engine/assets/environmentStatus'
import { afterNextFrame, meterAverageLuminance } from '../engine/metering'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { setBounceLight } from './actions'
import { BoundariesGroup } from './BoundsFields'
import { Button, buttonVariants } from './components/ui/button'
import type { ImportHdriResult } from './importHdri'
import { cn } from './lib/utils'
import { SliderField } from './SliderField'

/** A bundled HDRI, as `public/hdri/manifest.json` lists it: `defaultLux` is the illuminance a scene gets when the sky is first chosen. */
export type BundledHdri = { name: string; label: string; defaultLux: number }

/** Resolves after the browser has had a chance to paint (a display frame, or a short time when none comes: a hidden tab draws none). */
const afterPaint = (): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 100)
    requestAnimationFrame(() => {
      clearTimeout(timer)
      setTimeout(resolve, 0)
    })
  })

export const PROCESSING_IMAGE = 'Processing image…'
export const NOTHING_TO_METER = 'Nothing to meter'
export const CLIPPED_NOTICE = 'The brightest part of this image was limited. Total light is correct; the sun is slightly less intense than in the file.'
const LUX_PRESETS = [
  { label: 'Night', lux: 1 },
  { label: 'Interior', lux: 300 },
  { label: 'Overcast', lux: 10000 },
  { label: 'Sunny', lux: 100000 },
] as const
/** What a scene that has no illuminance yet gets when an imported image is chosen, so the choice shows. */
const IMPORTED_DEFAULT_LUX = 10000
/** How long Auto waits for a rendered frame before giving up. */
const AUTO_WAIT_MS = 2000
export const LAYOUT_METER_HINT = 'Switch to Lit view to meter'
export const VIEWER_EXPOSURE_HELP = 'Brightness of the editor view only. Each camera has its own exposure.'

/** One document edit (one undo step): applies the patch to the environment. */
const commit = (patch: Partial<Environment>) => useDocumentStore.getState().apply((d) => setEnvironment(d, patch))

/**
 * The environment controls: where the sky comes from, how bright it is (in lux, on an upward-facing surface), its rotation, whether it
 * is the background, and the viewer exposure (the editor view's; each camera has its own), with a one-shot Auto that meters the editor view;
 * whether surfaces bounce light (M3 Task 5c), and the scene's boundaries (M3 Task 5b).
 */
export function EnvironmentPanel({ bundled, onImportHdri }: { bundled: BundledHdri[]; onImportHdri: ((file: File) => Promise<ImportHdriResult>) | null }) {
  const env = useDocumentStore((s) => s.doc.environment)
  const assets = useDocumentStore((s) => s.doc.assets)
  const readOnly = useDocumentStore((s) => s.readOnly)
  // The environment object the last failed Auto saw: the notice lasts until the environment changes.
  const [nothingAt, setNothingAt] = useState<Environment | null>(null)
  const nothing = nothingAt === env
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const status = useEnvironmentStatus()
  const clipped = useEnvironmentClipped()
  // A scene with no illuminance yet gets the sky's own default, so the choice shows; one that has an illuminance keeps it.
  const choose = (source: EnvironmentSource, defaultLux: number) => commit({ source, ...(source.kind !== 'none' && env.illuminanceLux === 0 ? { illuminanceLux: defaultLux } : {}) })
  const imported = Object.values(assets).filter((a) => a.kind === 'hdri')
  const options: { key: string; label: string; source: EnvironmentSource; defaultLux: number }[] = [
    { key: 'none', label: 'None', source: { kind: 'none' }, defaultLux: 0 },
    ...bundled.map((b) => ({ key: `builtin:${b.name}`, label: b.label, source: { kind: 'builtin', name: b.name } as const, defaultLux: b.defaultLux })),
    ...imported.map((a) => ({ key: `asset:${a.id}`, label: a.name, source: { kind: 'asset', assetId: a.id } as const, defaultLux: IMPORTED_DEFAULT_LUX })),
  ]
  const importDisabled = readOnly || busy || onImportHdri === null

  // Meters on the next rendered frame, so an edit just made (a shadow refit, a texture that has just arrived) is in what is metered. The wait is
  // bounded (a hidden tab renders no frames), and the result is committed only into the scene that was loaded at the click.
  const auto = () => {
    const loaded = useDocumentStore.getState().loadGeneration()
    let done = false
    const timer = setTimeout(() => {
      done = true
    }, AUTO_WAIT_MS)
    const meter = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (useDocumentStore.getState().loadGeneration() !== loaded) return
      const average = meterAverageLuminance('editor')
      if (average === null || !(average > 0)) {
        setNothingAt(env)
        return
      }
      commit({ exposureEv: evForAverageLuminance(average) })
    }
    if (!afterNextFrame(meter)) {
      clearTimeout(timer)
      setNothingAt(env)
    }
  }

  return (
    <div role="region" aria-label="Environment panel" className="flex flex-col gap-3 p-2">
      <div role="radiogroup" aria-label="Source" className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Source</span>
        {options.map((o) => {
          const on = samePlain(env.source, o.source)
          return (
            <Button key={o.key} role="radio" aria-checked={on} variant={on ? 'active' : 'default'} disabled={readOnly} className="justify-start" onClick={() => choose(o.source, o.defaultLux)}>
              {o.label}
            </Button>
          )
        })}
        <label className={cn(buttonVariants(), 'relative cursor-pointer justify-start', importDisabled && 'pointer-events-none opacity-40')}>
          Import…
          <input
            type="file"
            accept=".hdr,.exr"
            aria-label="Import HDRI"
            disabled={importDisabled}
            className="absolute inset-0 size-full min-h-11 min-w-11 cursor-pointer opacity-0"
            onChange={(e) => {
              const input = e.currentTarget
              const file = input.files?.[0]
              input.value = ''
              if (!file || !onImportHdri) return
              setBusy(true)
              setMessage(null)
              // Decoding and measuring a large image blocks the page: let the message paint first.
              void afterPaint()
                .then(() => onImportHdri(file))
                .then((r) => setMessage(r.ok ? null : r.message))
                .catch((err: unknown) => {
                  console.error(err)
                  setMessage('That file could not be read as an HDRI image.')
                })
                .finally(() => setBusy(false))
            }}
          />
        </label>
        {busy && (
          <p role="status" className="text-sm text-muted-foreground">
            {PROCESSING_IMAGE}
          </p>
        )}
        {status === 'missing' && (
          <p role="status" className="text-sm text-destructive">
            Missing file
          </p>
        )}
        {status === 'ready' && clipped && (
          <p role="status" className="text-sm text-muted-foreground">
            {CLIPPED_NOTICE}
          </p>
        )}
        {status === 'unreadable' && (
          <p role="status" className="text-sm text-destructive">
            Unreadable file
          </p>
        )}
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <SliderField label="Illuminance" value={env.illuminanceLux} min={0.01} max={200000} step={1} scale="log" unit="lx" disabled={readOnly} onChange={(illuminanceLux) => commit({ illuminanceLux })} />
        <div className="flex flex-wrap gap-1">
          {LUX_PRESETS.map((p) => (
            <Button key={p.label} aria-label={`${p.label} ${p.lux} lux`} aria-pressed={env.illuminanceLux === p.lux} variant={env.illuminanceLux === p.lux ? 'active' : 'default'} disabled={readOnly} onClick={() => commit({ illuminanceLux: p.lux })}>
              {p.label}
              <span className="text-xs opacity-70">{p.lux}</span>
            </Button>
          ))}
        </div>
      </div>

      <SliderField label="Rotation" value={env.rotationDeg} min={0} max={360} step={1} unit="°" disabled={readOnly} onChange={(rotationDeg) => commit({ rotationDeg })} />

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Show background" disabled={readOnly} checked={env.showBackground} className="size-11" onChange={(e) => commit({ showBackground: e.target.checked })} />
        Show background
      </label>

      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Viewer exposure (EV)</span>
        <SliderField label="Viewer exposure" value={env.exposureEv} min={MIN_EV} max={MAX_EV} step={0.1} unit="EV" caption={false} disabled={readOnly} onChange={(exposureEv) => commit({ exposureEv })} />
        <p className="text-xs text-muted-foreground">{VIEWER_EXPOSURE_HELP}</p>
        <div className="flex items-center gap-2">
          <Button disabled={readOnly || !lit} onClick={auto}>
            {nothing ? NOTHING_TO_METER : 'Auto'}
          </Button>
          {!lit && <span className="text-xs text-muted-foreground">{LAYOUT_METER_HINT}</span>}
        </div>
      </div>

      <BounceToggle />

      <BoundariesGroup />
    </div>
  )
}

export const BOUNCE_HELP = 'Approximate: one bounce, no bounce shadows'

/**
 * "Bounce light" (M3 Task 5c): whether walls, the floor, objects and bounce boards bounce light (an approximate single bounce, whose light
 * casts no shadows, so it can leak through a wall). Stored on the scene; each change one undo step.
 */
function BounceToggle() {
  const on = useDocumentStore((s) => s.doc.bounce)
  const readOnly = useDocumentStore((s) => s.readOnly)
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" aria-label="Bounce light" aria-describedby="bounce-help" disabled={readOnly} checked={on} className="size-11" onChange={(e) => setBounceLight(e.target.checked)} />
        Bounce light
      </label>
      <p id="bounce-help" className="text-xs text-muted-foreground">
        {BOUNCE_HELP}
      </p>
    </div>
  )
}
