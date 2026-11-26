// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

function stub(maxTouchPoints: number, anyCoarse: boolean, primaryCoarse: boolean, anyFine: boolean) {
  vi.stubGlobal('navigator', { ...navigator, maxTouchPoints })
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q === '(any-pointer: coarse)' ? anyCoarse : q === '(pointer: coarse)' ? primaryCoarse : q === '(any-pointer: fine)' ? anyFine : false,
    addEventListener: () => {},
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function fresh() {
  vi.resetModules()
  return (await import('./deviceClass')).deviceClass()
}

it('a bare tablet is touch', async () => {
  stub(5, true, true, false)
  expect(await fresh()).toBe('touch')
})

it('an iPad with a trackpad (primary pointer fine, a fine pointer present) is still touch', async () => {
  stub(5, true, false, true)
  expect(await fresh()).toBe('touch')
})

it('a touch-screen laptop is touch (the safe budget)', async () => {
  stub(10, true, false, true)
  expect(await fresh()).toBe('touch')
})

it('a desktop with a mouse is pointer', async () => {
  stub(0, false, false, true)
  expect(await fresh()).toBe('pointer')
})
