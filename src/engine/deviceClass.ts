import { deviceClassOf, type DeviceClass } from '../core/view/quality'

/**
 * This device's class for the camera view's memory budgets (src/core/view/quality.ts): read from `(pointer: coarse)` and
 * `(any-pointer: fine)`, kept up to date when a mouse or trackpad is attached or removed (a change makes the camera view size itself again on
 * its next frame). 'pointer' where media queries are unavailable.
 */
let current: DeviceClass | null = null

function read(): DeviceClass {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'pointer'
  return deviceClassOf(window.matchMedia('(pointer: coarse)').matches, window.matchMedia('(any-pointer: fine)').matches)
}

export function deviceClass(): DeviceClass {
  if (current === null) {
    current = read()
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      for (const q of ['(pointer: coarse)', '(any-pointer: fine)']) window.matchMedia(q).addEventListener?.('change', () => (current = read()))
    }
  }
  return current
}
