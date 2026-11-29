import { useCallback, useRef, useState } from 'react'
import type { QualityChoice, QualityTestResult, QualityTier } from '../core/view/quality'
import { chooseQuality, runQualityTest } from '../engine/qualitySettings'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'
import { MenuBackdrop } from './MenuBackdrop'
import { Popup } from './Popup'
import { useDismiss } from './useDismiss'

export const TIER_LABELS: Record<QualityTier, string> = { high: 'High', medium: 'Medium', low: 'Low' }

/** What the Automatic choice says about the test: "Automatic (tested: Medium)", or that it is running or has not run. */
export function automaticLabel(test: QualityTestResult | null, testing: boolean): string {
  if (testing) return 'Automatic (testing…)'
  if (!test) return 'Automatic (not tested)'
  if (test.reason === 'interrupted') return `Automatic (test interrupted: ${TIER_LABELS[test.tier]})`
  return `Automatic (tested: ${TIER_LABELS[test.tier]})`
}

/** The test's reading, for the owner to compare devices: "Tested: 0.42 ms per test pass → High" (the per-gather time it decided by). */
export function testReading(test: QualityTestResult | null, testing: boolean): string {
  if (testing) return 'Testing…'
  if (!test) return 'Not tested on this device yet'
  const tier = TIER_LABELS[test.tier]
  if (test.reason === 'interrupted') return `The test was interrupted → ${tier} until the next start`
  if (test.medianMs === null) return `Tested: no measurement → ${tier}`
  const why = test.memoryCapped ? ' (the device reports 4 GB of memory or less)' : test.reason === 'few-samples' ? ' (few frames measured)' : test.reason === 'unstable' ? ' (unsteady timings)' : ''
  return `Tested: ${test.medianMs.toFixed(2)} ms per test pass → ${tier}${why}`
}

const CHOICES: QualityChoice[] = ['auto', 'high', 'medium', 'low']

/** The tier in use, as the settings are headed: "Quality: High", or "Quality: Auto (Medium)" when Automatic chose it, or that the test runs. */
export function qualityInUse(tier: QualityTier, choice: QualityChoice, testing: boolean): string {
  return testing ? 'Quality: Testing…' : choice === 'auto' ? `Quality: Auto (${TIER_LABELS[tier]})` : `Quality: ${TIER_LABELS[tier]}`
}

/**
 * The rendering quality in the toolbar: shows the tier in use ("Quality: High", or "Quality: Auto (Medium)" when Automatic chose it), and
 * opens a menu of Automatic (with the timing test's tier), High, Medium and Low, the test's reading and "Re-test". The choice is a device
 * setting (stored on the device, not in the scene, not undoable). Closes on Escape and on a tap outside, like the app's other menus.
 */
export function QualityControl() {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const tier = useEditorStore((s) => s.qualityTier)
  const choice = useEditorStore((s) => s.qualityChoice)
  const testing = useEditorStore((s) => s.qualityTesting)
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus()
  }, [])
  useDismiss(open, close)
  const label = qualityInUse(tier, choice, testing)
  return (
    <div className={open ? 'relative z-[35]' : 'relative'}>
      {open && <MenuBackdrop onClose={close} />}
      <Button ref={anchor} aria-expanded={open} aria-haspopup="dialog" variant={open ? 'active' : 'default'} className="whitespace-nowrap" onClick={() => setOpen((o) => !o)}>
        {label}
      </Button>
      {open && (
        <Popup anchor={anchor} className="w-[min(20rem,92vw)]">
          <QualitySettings onChosen={close} />
        </Popup>
      )}
    </div>
  )
}

/**
 * The quality settings: Automatic (with the timing test's tier), High, Medium and Low, the test's reading and "Re-test". `onChosen` is
 * called after a choice (the toolbar's menu closes then). The new layout's Camera ring shows them in a sheet.
 */
export function QualitySettings({ onChosen }: { onChosen(): void }) {
  const choice = useEditorStore((s) => s.qualityChoice)
  const tier = useEditorStore((s) => s.qualityTier)
  const test = useEditorStore((s) => s.qualityTest)
  const testing = useEditorStore((s) => s.qualityTesting)
  return (
    <div role="dialog" aria-label="Quality settings" className="flex flex-col gap-1 p-2">
      <h2 className="px-1 pb-1 text-sm font-semibold">{qualityInUse(tier, choice, testing)}</h2>
      <div role="radiogroup" aria-label="Quality" className="flex flex-col gap-1">
        {CHOICES.map((c) => {
          const on = choice === c
          return (
            <Button
              key={c}
              role="radio"
              aria-checked={on}
              variant={on ? 'active' : 'default'}
              className="justify-start"
              onClick={() => {
                chooseQuality(c)
                onChosen()
              }}
            >
              {c === 'auto' ? automaticLabel(test, testing) : TIER_LABELS[c]}
            </Button>
          )
        })}
      </div>
      <p className="px-1 pt-1 text-xs text-muted-foreground" role="status">
        {testReading(test, testing)}
      </p>
      <Button disabled={testing} onClick={() => void runQualityTest()}>
        {testing ? 'Testing…' : 'Re-test'}
      </Button>
      <p className="px-1 text-xs text-muted-foreground">Lower tiers draw fewer pixels, softer shadows and grainier blur. Sizes, brightness and framing are the same at every tier.</p>
    </div>
  )
}
