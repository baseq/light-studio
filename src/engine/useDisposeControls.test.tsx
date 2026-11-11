// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { useDisposeControls } from './useDisposeControls'

/** Behaves like three-stdlib's controls: the constructor connects to an element; connect/dispose add/remove listeners on `domElement`. */
class FakeControls {
  domElement: HTMLElement
  private handler = () => {}
  constructor(el: HTMLElement) {
    this.domElement = el
    this.connect(el)
  }
  connect(el: HTMLElement) {
    this.domElement = el
    el.addEventListener('pointerdown', this.handler)
    el.addEventListener('pointermove', this.handler)
  }
  dispose = vi.fn(() => {
    this.domElement.removeEventListener('pointerdown', this.handler)
    this.domElement.removeEventListener('pointermove', this.handler)
  })
}

/** Net listeners per element, counted by wrapping add/remove (same function added twice to one element counts once, as in the DOM). */
function track(el: HTMLElement) {
  const live = new Map<string, Set<unknown>>()
  const add = el.addEventListener.bind(el)
  const remove = el.removeEventListener.bind(el)
  el.addEventListener = ((t: string, l: unknown, o?: unknown) => {
    live.set(t, (live.get(t) ?? new Set()).add(l))
    add(t, l as EventListener, o as boolean)
  }) as typeof el.addEventListener
  el.removeEventListener = ((t: string, l: unknown, o?: unknown) => {
    live.get(t)?.delete(l)
    remove(t, l as EventListener, o as boolean)
  }) as typeof el.removeEventListener
  return () => [...live.values()].reduce((n, s) => n + s.size, 0)
}

function setup() {
  const wrapper = document.createElement('div') // what drei connects to: R3F's event source
  const canvas = document.createElement('canvas')
  wrapper.appendChild(canvas)
  const count = { wrapper: track(wrapper), canvas: track(canvas) }
  return { wrapper, canvas, count, controls: new FakeControls(wrapper) }
}

it.each([['plain', undefined], ['StrictMode', StrictMode]])('%s: one set of listeners on one element while mounted, none after unmount', (_n, wrapperEl) => {
  const { wrapper, count, controls } = setup()
  const { unmount } = renderHook(() => useDisposeControls(controls), { wrapper: wrapperEl })
  expect(count.wrapper() + count.canvas()).toBe(2) // pointerdown + pointermove, once
  expect(controls.domElement).toBe(wrapper)
  unmount()
  expect(count.wrapper()).toBe(0)
  expect(count.canvas()).toBe(0)
  expect(controls.dispose).toHaveBeenCalled()
})
