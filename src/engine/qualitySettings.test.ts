// @vitest-environment jsdom
import { BENCHMARK, TARGET_FRAME_MS, FRAME_PER_GATHER_MPX, largestGateMpx, type ScreenSize } from '../core/view/quality'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { QUALITY_CHOICE_KEY, QUALITY_TEST_KEY, chooseQuality, initQualitySettings, readQualitySettings, runQualityTest, setQualityTestRunner, startUpTestWanted } from './qualitySettings'

// The decision sees the screen: an 11-inch iPad's.
const SCREEN: ScreenSize = { width: 1194, height: 834, devicePixelRatio: 2 }
const limit = (tier: 'high' | 'medium') => TARGET_FRAME_MS / (FRAME_PER_GATHER_MPX[tier] * largestGateMpx(tier, SCREEN))
const run = (samplesMs: number[]) => ({ samplesMs, lightMs: samplesMs.map(() => 2), heavyMs: samplesMs.map((s) => 2 + 15 * s), gathers: 16, discarded: 0, warmUpMs: 40 })
const steady = (ms: number, n = 20) => run(Array.from({ length: n }, () => ms))
const state = () => useEditorStore.getState()

beforeEach(() => {
  localStorage.clear()
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  setQualityTestRunner(null)
  Object.defineProperty(window, 'screen', { configurable: true, value: { width: SCREEN.width, height: SCREEN.height } })
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: SCREEN.devicePixelRatio })
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('first start: nothing stored, Automatic, Medium until the test has run, and the test is wanted', () => {
  readQualitySettings()
  expect(state()).toMatchObject({ qualityChoice: 'auto', qualityTest: null, qualityTier: 'medium' })
  expect(startUpTestWanted()).toBe(true)
})

it('the test result is stored with the median, date and version; Automatic follows it; the next start does not test again', async () => {
  readQualitySettings()
  setQualityTestRunner(async () => steady(limit('medium') * 0.8))
  const r = await runQualityTest()
  expect(r).toMatchObject({ version: BENCHMARK.version, tier: 'medium', medianMs: limit('medium') * 0.8, reason: 'measured' })
  expect(Number.isNaN(Date.parse(r!.date))).toBe(false)
  expect(JSON.parse(localStorage.getItem(QUALITY_TEST_KEY)!)).toEqual(r)
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  readQualitySettings()
  expect(state()).toMatchObject({ qualityTier: 'medium', qualityTest: r })
  expect(startUpTestWanted()).toBe(false)
})

it('the decision uses this screen: the same timings choose a lower tier on a larger screen', async () => {
  readQualitySettings()
  const g = limit('high') * 0.9
  setQualityTestRunner(async () => steady(g))
  expect((await runQualityTest())!.tier).toBe('high')
  Object.defineProperty(window, 'screen', { configurable: true, value: { width: 1366, height: 1024 } })
  expect((await runQualityTest())!.tier).toBe('medium')
})

it('only a result the measurement decided is stored: too few frames or unsteady timings apply for the session, and the next start tests again', async () => {
  readQualitySettings()
  setQualityTestRunner(async () => run([0.05, 0.05]))
  expect(await runQualityTest()).toMatchObject({ reason: 'few-samples', tier: 'medium' })
  expect(state().qualityTier).toBe('medium')
  expect(localStorage.getItem(QUALITY_TEST_KEY)).toBeNull()
  setQualityTestRunner(async () => run([...Array(11).fill(0.05), ...Array(9).fill(5)]))
  expect(await runQualityTest()).toMatchObject({ reason: 'unstable', tier: 'low' })
  expect(localStorage.getItem(QUALITY_TEST_KEY)).toBeNull()
  readQualitySettings()
  expect(startUpTestWanted()).toBe(true)
})

it('a result of an older benchmark version is measured again', () => {
  localStorage.setItem(QUALITY_TEST_KEY, JSON.stringify({ version: BENCHMARK.version - 1, tier: 'high', medianMs: 1, date: '2026-01-01T00:00:00.000Z', reason: 'measured', memoryCapped: false }))
  readQualitySettings()
  expect(state().qualityTest).toBeNull()
  expect(startUpTestWanted()).toBe(true)
})

it('a chosen tier wins over the test; Automatic again follows it', async () => {
  readQualitySettings()
  setQualityTestRunner(async () => steady(limit('high') / 2))
  await runQualityTest()
  chooseQuality('low')
  expect(state().qualityTier).toBe('low')
  expect(localStorage.getItem(QUALITY_CHOICE_KEY)).toBe('low')
  chooseQuality('auto')
  expect(state().qualityTier).toBe('high')
})

it('abandoned (context lost) or failing: Medium for the session, nothing stored', async () => {
  readQualitySettings()
  setQualityTestRunner(async () => null)
  expect(await runQualityTest()).toMatchObject({ tier: 'medium', reason: 'interrupted', medianMs: null })
  expect(state()).toMatchObject({ qualityTier: 'medium', qualityTesting: false })
  expect(localStorage.getItem(QUALITY_TEST_KEY)).toBeNull()
  setQualityTestRunner(() => Promise.reject(new Error('cannot compile')))
  expect(await runQualityTest()).toMatchObject({ tier: 'medium', reason: 'interrupted' })
  expect(state().qualityTesting).toBe(false)
})

it('the settings are read once per page: a second initialisation (a remounted component) keeps a session-only result', async () => {
  initQualitySettings() // already done when the module was imported: does nothing
  setQualityTestRunner(async () => null)
  await runQualityTest()
  const session = state().qualityTest
  expect(session).toMatchObject({ reason: 'interrupted' })
  initQualitySettings()
  expect(state().qualityTest).toBe(session)
})

it('without localStorage the app still works: the result is kept for the session (so the next start tests again)', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied')
  })
  readQualitySettings()
  expect(state()).toMatchObject({ qualityChoice: 'auto', qualityTier: 'medium' })
  setQualityTestRunner(async () => steady(limit('high') / 2))
  await runQualityTest()
  expect(state().qualityTier).toBe('high')
  chooseQuality('low')
  expect(state().qualityTier).toBe('low')
})

it('one test at a time; none without a canvas', async () => {
  readQualitySettings()
  expect(await runQualityTest()).toBeNull()
  let finish: (v: ReturnType<typeof steady>) => void = () => {}
  setQualityTestRunner(() => new Promise((r) => (finish = r)))
  const first = runQualityTest()
  expect(state().qualityTesting).toBe(true)
  expect(await runQualityTest()).toBeNull()
  finish(steady(0.01))
  expect(await first).toMatchObject({ tier: 'high' })
})
