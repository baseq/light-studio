import { debugging, debugNote, setDebugSink } from './debugNote'

afterEach(() => setDebugSink(null))

test('without a sink a note does nothing, and its detail is never built', () => {
  const detail = vi.fn(() => ({ a: 1 }))
  expect(debugging()).toBe(false)
  debugNote('hold', 'fired', detail)
  expect(detail).not.toHaveBeenCalled()
})

test('with a sink a note reaches it with its detail', () => {
  const sink = vi.fn()
  setDebugSink(sink)
  expect(debugging()).toBe(true)
  debugNote('gizmo', 'press taken up', () => ({ pointerId: 3 }))
  expect(sink).toHaveBeenCalledWith('gizmo', 'press taken up', { pointerId: 3 })
})
