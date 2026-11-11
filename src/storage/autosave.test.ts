import { createEmptyScene } from '../core/schema/factory'
import { createAutosave } from './autosave'
import { StorageError, type SceneStorage, type SceneSummary } from './types'

type Write = { summary: SceneSummary; text: string }

function harness(o: { now?: () => number; slowWrite?: boolean } = {}) {
  const writes: Write[] = []
  let failure: Error | undefined
  let finish: (() => void) | undefined
  const storage: SceneStorage = {
    list: async () => [],
    listIds: async () => [],
    read: async () => '',
    remove: async () => {},
    async write(summary, text) {
      if (failure) {
        const f = failure
        failure = undefined
        throw f
      }
      if (o.slowWrite) await new Promise<void>((r) => (finish = r))
      writes.push({ summary, text })
    },
  }
  const listeners = new Set<() => void>()
  const doc = createEmptyScene('T', 1)
  const autosave = createAutosave({
    storage,
    sceneId: 's',
    getDoc: () => doc,
    subscribeDoc: (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    now: o.now ?? (() => 5),
  })
  return {
    autosave,
    writes,
    change: () => listeners.forEach((l) => l()),
    failNext: (e: Error) => (failure = e),
    finishWrite: () => finish?.(),
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('debounces changes into one write', async () => {
  const h = harness()
  h.change()
  h.change()
  expect(h.autosave.getStatus()).toBe('dirty')
  await vi.advanceTimersByTimeAsync(1000)
  expect(h.writes).toHaveLength(1)
  expect(h.autosave.getStatus()).toBe('saved')
})

it('stamps the modified time', async () => {
  const h = harness({ now: () => 777 })
  h.change()
  await vi.advanceTimersByTimeAsync(1000)
  expect(h.writes[0]?.summary.modified).toBe(777)
  expect(JSON.parse(h.writes[0]?.text ?? '{}').metadata.modified).toBe(777)
})

it('reports a failed write and retries on flush', async () => {
  const h = harness()
  h.failNext(new StorageError('quota', 'full'))
  h.change()
  await vi.advanceTimersByTimeAsync(1000)
  expect(h.autosave.getStatus()).toBe('error')
  await h.autosave.flush()
  expect(h.autosave.getStatus()).toBe('saved')
  expect(h.writes).toHaveLength(1)
})

it('saves again when the document changes during a save', async () => {
  const h = harness({ slowWrite: true })
  h.change()
  await vi.advanceTimersByTimeAsync(1000)
  h.change()
  h.finishWrite()
  await vi.advanceTimersByTimeAsync(1000)
  h.finishWrite()
  await vi.advanceTimersByTimeAsync(0)
  expect(h.writes).toHaveLength(2)
})

it('stops after dispose', async () => {
  const h = harness()
  h.autosave.dispose()
  h.change()
  await vi.advanceTimersByTimeAsync(5000)
  expect(h.writes).toHaveLength(0)
})

describe('maxWaitMs', () => {
  it('saves within maxWaitMs during continuous changes', async () => {
    const h = harness()
    h.change()
    for (let t = 500; t <= 4500; t += 500) {
      await vi.advanceTimersByTimeAsync(500)
      h.change() // the debounce restarts every time and never fires
    }
    expect(h.writes).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(500) // 5000 ms after the first change
    expect(h.writes).toHaveLength(1)
    expect(h.autosave.getStatus()).toBe('saved')
  })

  it('keeps saving about every maxWaitMs while changes continue, and settles once they stop', async () => {
    const h = harness()
    for (let t = 0; t < 8000; t += 500) {
      h.change()
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(h.writes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.writes).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.writes).toHaveLength(2)
    expect(h.autosave.getStatus()).toBe('saved')
  })

  it('a forced save failing reports the error like any other save', async () => {
    const h = harness()
    h.failNext(new StorageError('quota', 'full'))
    for (let t = 0; t < 5000; t += 500) {
      h.change()
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(h.autosave.getStatus()).toBe('error')
  })

  it('does not force a save when one has just happened', async () => {
    const h = harness()
    h.change()
    await vi.advanceTimersByTimeAsync(1000) // saved by the debounce
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.writes).toHaveLength(1)
  })
})
