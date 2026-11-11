// @vitest-environment jsdom
import { createEmptyScene } from '../core/schema/factory'
import { serializeScene } from '../core/schema/parse'
import { StorageError, type SceneStorage, type SceneSummary } from '../storage'
import { bootScene, LAST_SCENE_KEY, openScene } from './boot'

function memoryStorage(): SceneStorage {
  const map = new Map<string, { summary: SceneSummary; text: string }>()
  return {
    list: async () => [...map.values()].map((v) => v.summary).sort((a, b) => b.modified - a.modified),
    listIds: async () => [...map.keys()],
    read: async (id) => {
      const v = map.get(id)
      if (!v) throw new StorageError('not-found', id)
      return v.text
    },
    write: async (summary, text) => void map.set(summary.id, { summary, text }),
    remove: async (id) => void map.delete(id),
  }
}

const newerVersionText = JSON.stringify({ ...createEmptyScene('N', 1), version: 99 })

let storage: SceneStorage
beforeEach(() => {
  localStorage.clear()
  storage = memoryStorage()
})

it('creates and stores a first scene', async () => {
  const r = await bootScene(storage, () => 10)
  expect(r).toMatchObject({ kind: 'ready', doc: { metadata: { title: 'Untitled scene', created: 10 } } })
  expect(localStorage.getItem(LAST_SCENE_KEY)).toBe(r.sceneId)
  expect(await storage.list()).toHaveLength(1)
})

it('reopens the last scene', async () => {
  const doc = createEmptyScene('Mine', 5)
  await storage.write({ id: 'abc', title: 'Mine', modified: 5 }, serializeScene(doc))
  localStorage.setItem(LAST_SCENE_KEY, 'abc')
  const r = await bootScene(storage, () => 10)
  expect(r).toMatchObject({ kind: 'ready', sceneId: 'abc', doc: { metadata: { title: 'Mine' } } })
  expect(await storage.list()).toHaveLength(1)
})

it('starts fresh when the last scene is gone', async () => {
  localStorage.setItem(LAST_SCENE_KEY, 'gone')
  const r = await bootScene(storage, () => 10)
  expect(r.kind).toBe('ready')
  expect(r.sceneId).not.toBe('gone')
  expect(localStorage.getItem(LAST_SCENE_KEY)).toBe(r.sceneId)
})

it('propagates storage errors other than not-found', async () => {
  localStorage.setItem(LAST_SCENE_KEY, 'abc')
  storage.read = async () => {
    throw new StorageError('unavailable', 'x')
  }
  await expect(bootScene(storage, () => 10)).rejects.toMatchObject({ code: 'unavailable' })
})

it.each([
  ['{', 'not-json'],
  ['{"version":1}', 'invalid'],
  [newerVersionText, 'newer-version'],
])('returns recovery for damaged text and writes nothing (%s)', async (text, reason) => {
  await storage.write({ id: 'abc', title: 'X', modified: 1 }, text)
  localStorage.setItem(LAST_SCENE_KEY, 'abc')
  const r = await bootScene(storage, () => 10)
  expect(r).toMatchObject({ kind: 'recovery', sceneId: 'abc', reason, rawText: text })
  expect(await storage.read('abc')).toBe(text)
  expect(await storage.list()).toHaveLength(1)
})

it('openScene does not repoint the last scene and rejects an unknown id', async () => {
  await storage.write({ id: 'abc', title: 'X', modified: 1 }, serializeScene(createEmptyScene('X', 1)))
  await openScene(storage, 'abc')
  expect(localStorage.getItem(LAST_SCENE_KEY)).toBeNull()
  await expect(openScene(storage, 'nope')).rejects.toMatchObject({ code: 'not-found' })
})
