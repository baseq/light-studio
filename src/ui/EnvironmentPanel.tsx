import { useState } from 'react'
import { evForAverageLuminance, MAX_EV, MIN_EV } from '../core/light/exposure'
import { setEnvironment } from '../core/scene/edit'
import type { Environment, EnvironmentSource } from '../core/schema/types'
import { meterAverageLuminance } from '../engine/metering'
import { useDocumentStore } from '../store/documentStore'
import { Button, buttonVariants } from './components/ui/button'
import type { ImportHdriResult } from './importHdri'
import { cn } from './lib/utils'
import { SliderField } from './SliderField'

/** A bundled HDRI, as `public/hdri/manifest.json` lists it. */
export type BundledHdri = { name: string; label: string }

export const NOTHING_TO_METER = 'Nothing to meter'
const LUX_PRESETS = [
  { label: 'Night', lux: 1 },
  { label: 'Interior', lux: 300 },
  { label: 'Overcast', lux: 10000 },
  { label: 'Sunny', lux: 100000 },
] as const
/** What a scene that has no illuminance yet gets when an image is chosen, so the choice shows. */
const DEFAULT_LUX = 10000

const sameSource = (a: EnvironmentSource, b: EnvironmentSource): boolean =>
  a.kind === b.kind && (a.kind === 'builtin' ? a.name === (b as typeof a).name : a.kind === 'asset' ? a.assetId === (b as typeof a).assetId : true)

/** One document edit (one undo step): applies the patch to the environment. */
const commit = (patch: Partial<Environment>) => useDocumentStore.getState().apply((d) => setEnvironment(d, patch))

/**
 * The environment controls: where the sky comes from, how bright it is (in lux, on an upward-facing surface), its rotation, whether it
 * is the background, and the exposure, with a one-shot Auto that meters the current view.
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

  const choose = (source: EnvironmentSource) => commit({ source, ...(source.kind !== 'none' && env.illuminanceLux === 0 ? { illuminanceLux: DEFAULT_LUX } : {}) })
  const imported = Object.values(assets).filter((a) => a.kind === 'hdri')
  const options: { key: string; label: string; source: EnvironmentSource }[] = [
    { key: 'none', label: 'None', source: { kind: 'none' } },
    ...bundled.map((b) => ({ key: `builtin:${b.name}`, label: b.label, source: { kind: 'builtin', name: b.name } as const })),
    ...imported.map((a) => ({ key: `asset:${a.id}`, label: a.name, source: { kind: 'asset', assetId: a.id } as const })),
  ]
  const importDisabled = readOnly || busy || onImportHdri === null

  const auto = () => {
    const average = meterAverageLuminance()
    if (average === null || !(average > 0)) {
      setNothingAt(env)
      return
    }
    commit({ exposureEv: evForAverageLuminance(average) })
  }

  return (
    <div role="region" aria-label="Environment panel" className="flex flex-col gap-3 p-2">
      <div role="radiogroup" aria-label="Source" className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Source</span>
        {options.map((o) => {
          const on = sameSource(env.source, o.source)
          return (
            <Button key={o.key} role="radio" aria-checked={on} variant={on ? 'active' : 'default'} disabled={readOnly} className="justify-start" onClick={() => choose(o.source)}>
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
              onImportHdri(file)
                .then((r) => setMessage(r.ok ? null : r.message))
                .catch((err: unknown) => {
                  console.error(err)
                  setMessage('That file could not be read as an HDRI image.')
                })
                .finally(() => setBusy(false))
            }}
          />
        </label>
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
        <SliderField label="Exposure" value={env.exposureEv} min={MIN_EV} max={MAX_EV} step={0.1} unit="EV" disabled={readOnly} onChange={(exposureEv) => commit({ exposureEv })} />
        <div className="flex items-center gap-2">
          <Button disabled={readOnly} onClick={auto}>
            {nothing ? NOTHING_TO_METER : 'Auto'}
          </Button>
        </div>
      </div>
    </div>
  )
}
