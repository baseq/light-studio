import type { QualityChoice, QualityTestResult, QualityTier } from '../core/view/quality'
import { radioKeyDown } from './radioKeys'
import { chooseQuality, runQualityTest } from '../engine/qualitySettings'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'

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
 * The quality settings, headed with the tier in use: Automatic (with the timing test's tier), High, Medium and Low, the test's reading and
 * "Re-test". The choice is a device setting (stored on the device, not in the scene, not undoable). The Camera ring's "Quality" shows them
 * in a sheet, which `onChosen` closes after a choice.
 */
export function QualitySettings({ onChosen }: { onChosen(): void }) {
  const choice = useEditorStore((s) => s.qualityChoice)
  const tier = useEditorStore((s) => s.qualityTier)
  const test = useEditorStore((s) => s.qualityTest)
  const testing = useEditorStore((s) => s.qualityTesting)
  return (
    <div role="dialog" aria-label="Quality settings" className="flex flex-col gap-1 p-2">
      <h2 className="px-1 pb-1 text-sm font-semibold">{qualityInUse(tier, choice, testing)}</h2>
      {/* The arrow keys choose without closing (a click chooses and closes): deferred-minors B1. A held key does not run through every tier. */}
      <div role="radiogroup" aria-label="Quality" className="flex flex-col gap-1" onKeyDown={(e) => !e.repeat && radioKeyDown(e, CHOICES, choice, chooseQuality)}>
        {CHOICES.map((c) => {
          const on = choice === c
          return (
            <Button
              key={c}
              role="radio"
              aria-checked={on}
              data-value={c}
              tabIndex={on ? 0 : -1}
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
