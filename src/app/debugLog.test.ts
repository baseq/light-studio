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

// Before publishing: a link must not be able to send someone's interactions to a server on the internet.
test('?debug=<url> is accepted only for the page host, a private or Tailscale address, or this machine; anything else sends nothing', () => {
  for (const url of [
    'http://localhost:8787/log',
    'http://127.0.0.1:8787/log',
    'http://[::1]:8787/log',
    'http://10.1.2.3:9000/log',
    'http://172.16.0.5/log',
    'http://172.31.255.1/log',
    'http://192.168.1.20:8787/log',
    'http://100.92.19.69:8787/log',
    'http://100.127.0.1/log',
    'http://studio-pc.local:8787/log',
    'https://baseq.github.io/collector',
  ])
    expect(debugCollectorUrl(`?debug=${encodeURIComponent(url)}`, 'baseq.github.io'), url).toBe(url)
  for (const url of [
    'https://evil.example.com/log',
    'http://8.8.8.8/log',
    'http://172.32.0.1/log',
    'http://100.128.0.1/log',
    'http://192.169.1.1/log',
    'http://10.0.0.1.evil.com/log',
    'javascript:alert(1)',
    'ftp://10.0.0.2/log',
    'not a url',
  ])
    expect(debugCollectorUrl(`?debug=${encodeURIComponent(url)}`, 'baseq.github.io'), url).toBeNull()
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
