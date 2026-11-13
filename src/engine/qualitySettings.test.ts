// @vitest-environment jsdom
import { BENCHMARK, BENCHMARK_THRESHOLDS } from '../core/view/quality'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { QUALITY_CHOICE_KEY, QUALITY_TEST_KEY, chooseQuality, initQualitySettings, runQualityTest, setQualityTestRunner, startUpTestWanted } from './qualitySettings'

const [high, medium] = BENCHMARK_THRESHOLDS
const steady = (ms: number) => ({ samplesMs: Array.from({ length: 20 }, () => ms), discarded: 0, warmUpMs: 40 })
const state = () => useEditorStore.getState()
let webdriver = false

beforeEach(() => {
  localStorage.clear()
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  setQualityTestRunner(null)
  webdriver = false
  Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => webdriver })
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('first start: nothing stored, Automatic, Medium until the test has run, and the test is wanted', () => {
  initQualitySettings()
  expect(state()).toMatchObject({ qualityChoice: 'auto', qualityTest: null, qualityTier: 'medium' })
  expect(startUpTestWanted()).toBe(true)
})

it('the test result is stored with the median, date and version; Automatic follows it; the next start does not test again', async () => {
  initQualitySettings()
  setQualityTestRunner(async () => steady(medium!.maxMs * 0.8))
  const r = await runQualityTest()
  expect(r).toMatchObject({ version: BENCHMARK.version, tier: 'medium', medianMs: medium!.maxMs * 0.8, reason: 'measured' })
  expect(Number.isNaN(Date.parse(r!.date))).toBe(false)
  expect(JSON.parse(localStorage.getItem(QUALITY_TEST_KEY)!)).toEqual(r)
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  initQualitySettings()
  expect(state()).toMatchObject({ qualityTier: 'medium', qualityTest: r })
  expect(startUpTestWanted()).toBe(false)
})

it('a result of an older benchmark version is measured again', () => {
  localStorage.setItem(QUALITY_TEST_KEY, JSON.stringify({ version: BENCHMARK.version - 1, tier: 'high', medianMs: 1, date: '2026-01-01T00:00:00.000Z', reason: 'measured', memoryCapped: false }))
  initQualitySettings()
  expect(state().qualityTest).toBeNull()
  expect(startUpTestWanted()).toBe(true)
})

it('a chosen tier wins over the test; Automatic again follows it', async () => {
  initQualitySettings()
  setQualityTestRunner(async () => steady(high!.maxMs / 2))
  await runQualityTest()
  chooseQuality('low')
  expect(state().qualityTier).toBe('low')
  expect(localStorage.getItem(QUALITY_CHOICE_KEY)).toBe('low')
  chooseQuality('auto')
  expect(state().qualityTier).toBe('high')
})

it('abandoned (context lost) or failing: Medium for the session, nothing stored', async () => {
  initQualitySettings()
  setQualityTestRunner(async () => null)
  expect(await runQualityTest()).toMatchObject({ tier: 'medium', reason: 'interrupted', medianMs: null })
  expect(state()).toMatchObject({ qualityTier: 'medium', qualityTesting: false })
  expect(localStorage.getItem(QUALITY_TEST_KEY)).toBeNull()
  setQualityTestRunner(() => Promise.reject(new Error('cannot compile')))
  expect(await runQualityTest()).toMatchObject({ tier: 'medium', reason: 'interrupted' })
  expect(state().qualityTesting).toBe(false)
})

it('without localStorage the app still works: the result is kept for the session (so the next start tests again)', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied')
  })
  initQualitySettings()
  expect(state()).toMatchObject({ qualityChoice: 'auto', qualityTier: 'medium' })
  setQualityTestRunner(async () => steady(high!.maxMs / 2))
  await runQualityTest()
  expect(state().qualityTier).toBe('high')
  chooseQuality('low')
  expect(state().qualityTier).toBe('low')
})

it('under browser automation the test does not start by itself and Automatic is High (the tier the browser tests were written at)', () => {
  webdriver = true
  initQualitySettings()
  expect(state()).toMatchObject({ qualityChoice: 'auto', qualityTier: 'high' })
  expect(startUpTestWanted()).toBe(false)
  // A stored choice still applies.
  localStorage.setItem(QUALITY_CHOICE_KEY, 'low')
  initQualitySettings()
  expect(state().qualityTier).toBe('low')
})

it('one test at a time; none without a canvas', async () => {
  initQualitySettings()
  expect(await runQualityTest()).toBeNull()
  let finish: (v: ReturnType<typeof steady>) => void = () => {}
  setQualityTestRunner(() => new Promise((r) => (finish = r)))
  const first = runQualityTest()
  expect(state().qualityTesting).toBe(true)
  expect(await runQualityTest()).toBeNull()
  finish(steady(1))
  expect(await first).toMatchObject({ tier: 'high' })
})
