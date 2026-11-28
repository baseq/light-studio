// @vitest-environment jsdom
import { hideBootLoader } from './bootLoader'

afterEach(() => document.body.replaceChildren())

const addLoader = () => {
  const el = document.createElement('div')
  el.id = 'boot-loader'
  document.body.append(el)
  return el
}

it('fades the start-up loader out, stops it catching input, and removes it when the fade ends', () => {
  const el = addLoader()
  hideBootLoader()
  expect(el.classList.contains('boot-loader-hidden')).toBe(true)
  expect(el.style.pointerEvents).toBe('none')
  el.dispatchEvent(new Event('transitionend'))
  expect(document.getElementById('boot-loader')).toBeNull()
})

it('removes the loader even when no transition runs (reduced motion, background tab)', () => {
  vi.useFakeTimers()
  try {
    addLoader()
    hideBootLoader()
    vi.advanceTimersByTime(1000)
    expect(document.getElementById('boot-loader')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('does nothing when there is no loader, and is safe to call twice', () => {
  expect(() => hideBootLoader()).not.toThrow()
  addLoader()
  hideBootLoader()
  expect(() => hideBootLoader()).not.toThrow()
})
