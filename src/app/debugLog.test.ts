// @vitest-environment jsdom
import { debugging, debugNote } from '../engine/debugNote'
import { useEditorStore } from '../store/editorStore'
import { DEBUG_PORT, debugCollectorUrl, installDebugLog } from './debugLog'

test('the log is off without debug in the address; ?debug sends to the page host, ?debug=<url> to that url', () => {
  expect(debugCollectorUrl('', 'pc')).toBeNull()
  expect(debugCollectorUrl('?layout=new&e2e', 'pc')).toBeNull()
  expect(debugCollectorUrl('?layout=new&debug', '100.79.181.77')).toBe(`http://100.79.181.77:${DEBUG_PORT}/log`)
  expect(debugCollectorUrl('?debug=http://10.0.0.2:9000/log', 'pc')).toBe('http://10.0.0.2:9000/log')
})

test('installed, it sends events, notes and state changes in batches; uninstalled, it leaves nothing behind', async () => {
  vi.useFakeTimers()
  const bodies: { session: string; lines: Record<string, unknown>[] }[] = []
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string))
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetchMock)
  try {
    const stop = installDebugLog('http://pc:8787/log')
    expect(debugging()).toBe(true)
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 6 }))
    debugNote('hold', 'fired', () => ({ pointerId: 1 }))
    useEditorStore.getState().setStage('light')
    await vi.advanceTimersByTimeAsync(600)
    expect(fetchMock).toHaveBeenCalledWith('http://pc:8787/log', expect.objectContaining({ method: 'POST' }))
    const lines = bodies.flatMap((b) => b.lines)
    expect(lines).toContainEqual(expect.objectContaining({ kind: 'meta' }))
    expect(lines).toContainEqual(expect.objectContaining({ kind: 'event', type: 'click', x: 5, y: 6, prevented: false, preventedLast: false }))
    expect(lines).toContainEqual(expect.objectContaining({ kind: 'note', source: 'hold', what: 'fired', pointerId: 1 }))
    expect(lines).toContainEqual(expect.objectContaining({ kind: 'state', stage: 'light' }))
    stop()
    expect(debugging()).toBe(false)
    fetchMock.mockClear()
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(600)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain('debug')
  } finally {
    useEditorStore.getState().setStage('set')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
