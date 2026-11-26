import { deviceClassOf, type DeviceClass } from '../core/view/quality'

/**
 * This device's class for the camera view's memory budgets (src/core/view/quality.ts): read from `navigator.maxTouchPoints` and
 * `(any-pointer: coarse)`, kept up to date when that query changes (a change makes the camera view size itself again on its next frame).
 * 'pointer' where media queries are unavailable.
 */
let current: DeviceClass | null = null

const ANY_COARSE = '(any-pointer: coarse)'

function read(): DeviceClass {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'pointer'
  const touchPoints = typeof navigator === 'undefined' ? 0 : (navigator.maxTouchPoints ?? 0)
  return deviceClassOf(touchPoints, window.matchMedia(ANY_COARSE).matches)
}

export function deviceClass(): DeviceClass {
  if (current === null) {
    current = read()
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      window.matchMedia(ANY_COARSE).addEventListener?.('change', () => (current = read()))
    }
  }
  return current
}
