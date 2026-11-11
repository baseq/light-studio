import { createEmptyScene } from '../core/schema/factory'
import { createAutosave } from './autosave'
import { sceneWith } from './testScene'
import { StorageError, type SceneStorage, type SceneSummary } from './types'

type Write = { summary: SceneSummary; text: string }

function harness(o: { now?: () => number; slowWrite?: boolean } = {}) {
  const writes: Write[] = []
  let failure: Error | undefined
  let finish: (() => void) | undefined
  const storage: SceneStorage = {
    list: async () => [],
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

it('writes the ids of the assets the document refers to in the summary, without changing the document', async () => {
  const A = 'a'.repeat(64)
  const doc = sceneWith('T', [A])
  const before = structuredClone(doc)
  const writes: SceneSummary[] = []
  let change = () => {}
  const autosave = createAutosave({
    storage: { list: async () => [], read: async () => '', remove: async () => {}, write: async (s) => void writes.push(s) },
    sceneId: 's',
    getDoc: () => doc,
    subscribeDoc: (cb) => {
      change = cb
      return () => {}
    },
    now: () => 5,
  })
  change()
  await autosave.flush()
  autosave.dispose()
  expect(writes[0]?.assetIds).toEqual([A])
  expect(doc).toEqual(before)
})
