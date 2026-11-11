import { removeUnreferencedAssets } from './assetGc'
import { createMemoryAssets } from './memoryAssets'
import { sceneTextWith } from './testScene'
import { StorageError, type AppStorage, type SceneStorage, type SceneSummary } from './types'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)

async function setup(blobs: string[], scenes: { summary: SceneSummary; text?: string }[]) {
  const assets = createMemoryAssets()
  for (const id of blobs) await assets.put(id, new Blob([id]))
  const reads: string[] = []
  const hooks = { failList: false }
  const sceneStorage: SceneStorage = {
    list: async () => {
      if (hooks.failList) throw new Error('list failed')
      return scenes.map((s) => s.summary)
    },
    read: async (id) => {
      reads.push(id)
      const s = scenes.find((x) => x.summary.id === id)
      if (s?.text === undefined) throw new StorageError('not-found', id)
      return s.text
    },
    write: async () => {},
    remove: async () => {},
  }
  const storage: AppStorage = { scenes: sceneStorage, assets }
  return { storage, assets, reads, hooks }
}

const sum = (id: string, assetIds?: string[]): SceneSummary => ({ id, title: id, modified: 1, ...(assetIds ? { assetIds } : {}) })

it('removes only blobs no scene refers to', async () => {
  const t = await setup([A, B, C], [{ summary: sum('s1', [A]) }, { summary: sum('s2', [A, B]) }])
  expect(await removeUnreferencedAssets(t.storage)).toEqual([C])
  expect((await t.assets.list()).sort()).toEqual([A, B])
  expect(t.reads).toEqual([]) // summaries with assetIds are trusted without reading the scenes
})

it('removes nothing when listing scenes fails', async () => {
  const t = await setup([A], [{ summary: sum('s1', []) }])
  t.hooks.failList = true
  await expect(removeUnreferencedAssets(t.storage)).rejects.toThrow('list failed')
  expect(await t.assets.list()).toEqual([A])
})

it('an M0 summary without assetIds is resolved by reading and parsing its scene', async () => {
  const t = await setup([A, B], [{ summary: sum('m0'), text: sceneTextWith('Old', [A]) }, { summary: sum('s2', []) }])
  expect(await removeUnreferencedAssets(t.storage)).toEqual([B])
  expect(t.reads).toEqual(['m0'])
  expect(await t.assets.list()).toEqual([A])
})

it('removes nothing when a scene without assetIds cannot be read or parsed', async () => {
  for (const text of [undefined, '{ not json']) {
    const t = await setup([A, B], [{ summary: sum('m0'), text }, { summary: sum('s2', [A]) }])
    expect(await removeUnreferencedAssets(t.storage)).toEqual([])
    expect((await t.assets.list()).sort()).toEqual([A, B])
  }
})

it('a version 1 scene (no assets table) written by M0 refers to nothing', async () => {
  const old = JSON.parse(sceneTextWith('v1', []))
  old.version = 1
  delete old.assets
  delete old.environment
  const t = await setup([A], [{ summary: sum('m0'), text: JSON.stringify(old) }])
  expect(await removeUnreferencedAssets(t.storage)).toEqual([A])
})
