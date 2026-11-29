// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BENCHMARK, type QualityTestResult } from '../core/view/quality'
import { QUALITY_CHOICE_KEY, QUALITY_TEST_KEY, readQualitySettings as initQualitySettings, setQualityTestRunner } from '../engine/qualitySettings'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { qualityInUse, QualityControl, QualitySettings, testReading } from './QualityControl'

const tested = (tier: 'high' | 'medium' | 'low', medianMs: number | null = 0.42): QualityTestResult => ({ version: BENCHMARK.version, tier, medianMs, date: '2026-11-13T10:00:00.000Z', reason: medianMs === null ? 'no-samples' : 'measured', memoryCapped: false })

beforeEach(() => {
  localStorage.clear()
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  setQualityTestRunner(null)
})

const control = () => screen.getByRole('button', { name: /^Quality/ })
const open = () => userEvent.click(control())

it('shows the tier in use in its accessible name: Automatic with the test\'s tier, or the chosen one; a 44 px target', () => {
  localStorage.setItem(QUALITY_TEST_KEY, JSON.stringify(tested('medium')))
  initQualitySettings()
  render(<QualityControl />)
  expect(control()).toHaveAccessibleName('Quality: Auto (Medium)')
  expect(control().className).toContain('min-h-11')
  expect(control().className).toContain('min-w-11')
  // It opens a dialog (a radio group, a reading and a button), not a menu.
  expect(control()).toHaveAttribute('aria-haspopup', 'dialog')
  act(() => useEditorStore.setState({ qualityChoice: 'low', qualityTier: 'low' }))
  expect(control()).toHaveAccessibleName('Quality: Low')
})

it('offers Automatic (tested: Medium), High, Medium and Low as radios, the test\'s reading and Re-test, every one a 44 px target', async () => {
  localStorage.setItem(QUALITY_TEST_KEY, JSON.stringify(tested('medium')))
  initQualitySettings()
  render(<QualityControl />)
  await open()
  expect(screen.getByRole('dialog', { name: 'Quality settings' })).toBeTruthy()
  const radios = screen.getAllByRole('radio')
  expect(radios.map((r) => r.textContent)).toEqual(['Automatic (tested: Medium)', 'High', 'Medium', 'Low'])
  expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false'])
  for (const r of radios) expect(r.className).toContain('min-h-11')
  expect(screen.getByText('Tested: 0.42 ms per test pass → Medium')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Re-test' }).className).toContain('min-h-11')
})

it('a choice is applied at once, stored on the device (not in the scene, not undoable), and closes the menu', async () => {
  initQualitySettings()
  render(<QualityControl />)
  await open()
  await userEvent.click(screen.getByRole('radio', { name: 'Low' }))
  expect(useEditorStore.getState()).toMatchObject({ qualityChoice: 'low', qualityTier: 'low' })
  expect(localStorage.getItem(QUALITY_CHOICE_KEY)).toBe('low')
  expect(screen.queryByRole('radio')).toBeNull()
  expect(useDocumentStore.getState().canUndo).toBe(false)
  // Read back at the next start.
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  initQualitySettings()
  expect(useEditorStore.getState()).toMatchObject({ qualityChoice: 'low', qualityTier: 'low' })
})

it('closes on Escape and on a tap outside, choosing nothing', async () => {
  initQualitySettings()
  render(<QualityControl />)
  await open()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('radio')).toBeNull()
  await open()
  await userEvent.click(screen.getByTestId('menu-backdrop'))
  expect(screen.queryByRole('radio')).toBeNull()
  expect(useEditorStore.getState().qualityChoice).toBe('auto')
})

it('Re-test runs the timing test, stores its result, and Automatic follows it', async () => {
  initQualitySettings()
  let finish: (v: { samplesMs: number[]; lightMs: number[]; heavyMs: number[]; gathers: number; discarded: number; warmUpMs: number }) => void = () => {}
  setQualityTestRunner(() => new Promise((r) => (finish = r)))
  render(<QualityControl />)
  await open()
  await userEvent.click(screen.getByRole('button', { name: 'Re-test' }))
  expect(screen.getByRole('radio', { name: 'Automatic (testing…)' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Testing…' })).toBeDisabled()
  // Fast enough for High on any screen.
  await act(async () => finish({ samplesMs: Array.from({ length: 20 }, () => 0.01), lightMs: [], heavyMs: [], gathers: 16, discarded: 0, warmUpMs: 50 }))
  expect(useEditorStore.getState()).toMatchObject({ qualityTier: 'high', qualityTesting: false })
  expect(screen.getByRole('radio', { name: 'Automatic (tested: High)' })).toBeTruthy()
  expect(JSON.parse(localStorage.getItem(QUALITY_TEST_KEY)!)).toMatchObject({ version: BENCHMARK.version, tier: 'high', medianMs: 0.01 })
})

it('the reading names the median and the tier, or why the test could not decide by speed alone', () => {
  expect(testReading(null, false)).toBe('Not tested on this device yet')
  expect(testReading(tested('high', 0.304), false)).toBe('Tested: 0.30 ms per test pass → High')
  expect(testReading(tested('medium', null), false)).toBe('Tested: no measurement → Medium')
  expect(testReading({ ...tested('medium', 0.2), memoryCapped: true }, false)).toBe('Tested: 0.20 ms per test pass → Medium (the device reports 4 GB of memory or less)')
  expect(testReading({ ...tested('medium'), medianMs: null, reason: 'interrupted' }, false)).toBe('The test was interrupted → Medium until the next start')
})

it('the settings (the Camera ring’s Quality) are headed with the tier in use, as the toolbar’s control was named', () => {
  localStorage.setItem(QUALITY_TEST_KEY, JSON.stringify(tested('medium')))
  initQualitySettings()
  render(<QualitySettings onChosen={() => {}} />)
  expect(screen.getByRole('heading', { name: 'Quality: Auto (Medium)' })).toBeTruthy()
  act(() => useEditorStore.setState({ qualityChoice: 'low', qualityTier: 'low' }))
  expect(screen.getByRole('heading', { name: 'Quality: Low' })).toBeTruthy()
  act(() => useEditorStore.setState({ qualityTesting: true }))
  expect(screen.getByRole('heading', { name: 'Quality: Testing…' })).toBeTruthy()
  expect(qualityInUse('high', 'auto', false)).toBe('Quality: Auto (High)')
})
