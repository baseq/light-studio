import { decideTier, effectiveTier, parseQualityChoice, parseQualityTest, BENCHMARK, type QualityChoice, type QualityTestResult, type QualityTier } from '../core/view/quality'
import { useEditorStore } from '../store/editorStore'
import type { BenchmarkRun } from './qualityBenchmark'

/**
 * The quality tier in use (the editor store's `qualityTier`): the user's choice in the Quality control, or for Automatic the start-up timing
 * test's tier. Both are device settings kept in `localStorage` (not in the scene, not undoable):
 *   - `light-studio:quality`: the choice ('auto', 'high', 'medium' or 'low');
 *   - `light-studio:quality-test`: the test's result (tier, median frame time, date, benchmark version: a result of another version is
 *     measured again).
 * The test runs once, at the first start with no stored result, once the viewport is idle (src/engine/QualityTest.tsx), and again only on
 * "Re-test". Where `localStorage` cannot be written the result lives for the session and the test runs at each start; until it has run,
 * Automatic is Medium.
 *
 * Under browser automation (`navigator.webdriver`: the e2e suite) the test does not run by itself, and Automatic is High, the tier every
 * existing browser test was written at, unless the page's URL has `quality-test` (a test that wants the start-up test).
 */

export const QUALITY_CHOICE_KEY = 'light-studio:quality'
export const QUALITY_TEST_KEY = 'light-studio:quality-test'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

/** Driven by browser automation without asking for the timing test (see above). */
export function automatedWithoutTest(): boolean {
  if (typeof navigator === 'undefined' || navigator.webdriver !== true) return false
  return typeof window === 'undefined' || !new URLSearchParams(window.location.search).has('quality-test')
}

/** Automatic's tier before the test has a result. */
export function fallbackTier(): QualityTier {
  return automatedWithoutTest() ? 'high' : 'medium'
}

function apply(choice: QualityChoice, test: QualityTestResult | null): void {
  useEditorStore.setState({ qualityChoice: choice, qualityTest: test, qualityTier: effectiveTier(choice, test, fallbackTier()) })
}

/** Reads the stored choice and test result into the editor store (once, before the viewport's first frame). */
export function initQualitySettings(): void {
  apply(parseQualityChoice(read(QUALITY_CHOICE_KEY)), parseQualityTest(read(QUALITY_TEST_KEY)))
}

/** The user's choice in the Quality control: stored, and applied at once. */
export function chooseQuality(choice: QualityChoice): void {
  write(QUALITY_CHOICE_KEY, choice)
  apply(choice, useEditorStore.getState().qualityTest)
}

/** Whether the timing test should run now that the app has started: no result yet (stored or from this session), and not automated. */
export function startUpTestWanted(): boolean {
  const s = useEditorStore.getState()
  return s.qualityTest === null && !s.qualityTesting && !automatedWithoutTest()
}

/** The renderer-side test, registered by the component inside the canvas (null without a canvas). */
type Runner = () => Promise<BenchmarkRun | null>
let runner: Runner | null = null

export function setQualityTestRunner(next: Runner | null): void {
  runner = next
}

/** The device's memory as the browser reports it (GB; Chrome only, rounded and capped at 8), or undefined. */
function deviceMemoryGb(): number | undefined {
  const m = typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: unknown }).deviceMemory
  return typeof m === 'number' ? m : undefined
}

let lastRun: BenchmarkRun | null = null

/** The frame times of the last test run in this session (for the browser tests and the owner's checks), or null. */
export function lastQualityTestRun(): BenchmarkRun | null {
  return lastRun
}

/**
 * Runs the timing test now (the start-up test, or "Re-test"), stores its result and applies it (Automatic follows it). Abandoned (the
 * WebGL context was lost): Medium for this session, nothing stored, so the next start tests again. Resolves with the result, or null when
 * it could not run (no canvas, or already running).
 */
export async function runQualityTest(): Promise<QualityTestResult | null> {
  const run = runner
  if (!run || useEditorStore.getState().qualityTesting) return null
  useEditorStore.setState({ qualityTesting: true })
  let result: QualityTestResult
  try {
    // A failure of the test itself (a driver that cannot compile its programs, say) counts as abandoned.
    const measured = await run().catch(() => null)
    lastRun = measured
    const date = new Date().toISOString()
    if (measured === null) {
      result = { version: BENCHMARK.version, tier: 'medium', medianMs: null, date, reason: 'interrupted', memoryCapped: false }
    } else {
      const d = decideTier({ samplesMs: measured.samplesMs, deviceMemoryGb: deviceMemoryGb() })
      result = { version: BENCHMARK.version, tier: d.tier, medianMs: d.medianMs, date, reason: d.reason, memoryCapped: d.memoryCapped }
      write(QUALITY_TEST_KEY, JSON.stringify(result))
    }
  } finally {
    useEditorStore.setState({ qualityTesting: false })
  }
  apply(useEditorStore.getState().qualityChoice, result)
  return result
}
