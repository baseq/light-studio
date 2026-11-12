import { IDBFactory } from 'fake-indexeddb'
import { fakeOpfsRoot } from '../storage/testing/fakeOpfs'
import { runStorageSelfTest, SELF_TEST_DIRECTORY } from './StorageSelfTest'

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

const databaseNames = async () => (await indexedDB.databases()).map((d) => d.name).sort()

it('on IndexedDB uses databases of its own, never the app’s, and deletes them afterwards', async () => {
  await runStorageSelfTest('idb')
  const names = await databaseNames()
  expect(names).not.toContain('light-studio')
  expect(names).not.toContain('light-studio-assets')
  expect(names).toEqual([])
})

it('on OPFS works in a directory of its own, never the app’s scenes or assets, and removes it afterwards', async () => {
  const app = fakeOpfsRoot()
  const own = fakeOpfsRoot({ clock: Date.now })
  const removed: [string, unknown][] = []
  const root = {
    getDirectoryHandle: vi.fn(async (name: string) => {
      if (name !== SELF_TEST_DIRECTORY) return app.root.getDirectoryHandle(name)
      return own.handle
    }),
    removeEntry: vi.fn(async (name: string, options?: unknown) => void removed.push([name, options])),
  } as unknown as FileSystemDirectoryHandle
  await runStorageSelfTest('opfs', root)
  expect(vi.mocked(root.getDirectoryHandle).mock.calls.map(([name]) => name)).toEqual([SELF_TEST_DIRECTORY])
  expect(own.root.getDirectoryHandle).toHaveBeenCalled() // the round trip ran inside its own directory
  expect(app.files.size + app.blobs.size).toBe(0)
  // A run that was interrupted before is cleared first, and this one is removed at the end.
  expect(removed).toEqual([
    [SELF_TEST_DIRECTORY, { recursive: true }],
    [SELF_TEST_DIRECTORY, { recursive: true }],
  ])
  expect(SELF_TEST_DIRECTORY).not.toMatch(/^(scenes|assets)$/)
})
