import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { createIdbStorage } from './idbStorage'

beforeEach(() => {
  // Fresh database state per test.
  globalThis.indexedDB = new IDBFactory()
})

it('writes, lists newest first, reads and removes', async () => {
  const s = createIdbStorage()
  await s.write({ id: 'a', title: 'A', modified: 1 }, 'ta')
  await s.write({ id: 'b', title: 'B', modified: 2 }, 'tb')
  expect(await s.list()).toEqual([
    { id: 'b', title: 'B', modified: 2 },
    { id: 'a', title: 'A', modified: 1 },
  ])
  expect(await s.read('a')).toBe('ta')
  await s.remove('a')
  await s.remove('a')
  await expect(s.read('a')).rejects.toMatchObject({ code: 'not-found' })
})

it('overwrites an existing scene', async () => {
  const s = createIdbStorage()
  await s.write({ id: 'a', title: 'A', modified: 1 }, 'v1')
  await s.write({ id: 'a', title: 'A2', modified: 3 }, 'v2')
  expect(await s.read('a')).toBe('v2')
  expect(await s.list()).toHaveLength(1)
})

it('maps QuotaExceededError to StorageError quota', async () => {
  const s = createIdbStorage()
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
  await expect(s.write({ id: 'a', title: 'A', modified: 1 }, 't')).rejects.toMatchObject({
    code: 'quota',
  })
  spy.mockRestore()
})

it('listIds returns the keys of the stored records', async () => {
  const s = createIdbStorage()
  await s.write({ id: 'a', title: 'A', modified: 1 }, 'ta')
  await s.write({ id: 'b', title: 'B', modified: 2 }, 'tb')
  expect((await s.listIds()).sort()).toEqual(['a', 'b'])
})
