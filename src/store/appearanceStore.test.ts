// @vitest-environment jsdom
import { APPEARANCE_KEY, connectAppearance, useAppearanceStore } from './appearanceStore'

/** A stand-in for matchMedia('(prefers-color-scheme: dark)') whose answer and change events the test drives. */
function fakeDevice(dark: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>()
  const query = {
    matches: dark,
    addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.delete(l),
  }
  window.matchMedia = vi.fn().mockReturnValue(query) as unknown as typeof window.matchMedia
  return {
    set(next: boolean) {
      query.matches = next
      for (const l of listeners) l({ matches: next })
    },
    listeners,
  }
}

const A = () => useAppearanceStore.getState()
const root = () => document.documentElement

let disconnect: (() => void) | null = null
beforeEach(() => {
  localStorage.clear()
  root().classList.remove('dark')
})
const realMatchMedia = window.matchMedia
afterEach(() => {
  disconnect?.()
  disconnect = null
  window.matchMedia = realMatchMedia
  root().classList.remove('dark')
  root().style.colorScheme = ''
})

describe('appearance (dark-appearance design, rule 1)', () => {
  it('is Automatic by default and follows the device, live', () => {
    const device = fakeDevice(false)
    disconnect = connectAppearance()
    expect(A().choice).toBe('automatic')
    expect(A().dark).toBe(false)
    expect(root().classList.contains('dark')).toBe(false)
    device.set(true)
    expect(A().dark).toBe(true)
    expect(root().classList.contains('dark')).toBe(true)
    expect(root().style.colorScheme).toBe('dark')
  })

  it('Light or Dark holds whatever the device says, and is kept on the device', () => {
    const device = fakeDevice(true)
    disconnect = connectAppearance()
    A().choose('light')
    expect(A().dark).toBe(false)
    expect(root().classList.contains('dark')).toBe(false)
    expect(root().style.colorScheme).toBe('light')
    device.set(false)
    A().choose('dark')
    expect(A().dark).toBe(true)
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe('dark')
    A().choose('automatic')
    expect(A().dark).toBe(false)
  })

  it('starts from the stored choice; an unreadable one is Automatic', () => {
    fakeDevice(false)
    localStorage.setItem(APPEARANCE_KEY, 'dark')
    disconnect = connectAppearance()
    expect(A().choice).toBe('dark')
    expect(root().classList.contains('dark')).toBe(true)
    disconnect()
    localStorage.setItem(APPEARANCE_KEY, 'purple')
    disconnect = connectAppearance()
    expect(A().choice).toBe('automatic')
    expect(A().dark).toBe(false)
  })

  it('stops following the device once disconnected', () => {
    const device = fakeDevice(false)
    disconnect = connectAppearance()
    disconnect()
    disconnect = null
    expect(device.listeners.size).toBe(0)
  })
})
