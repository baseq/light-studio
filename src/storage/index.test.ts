import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { openStorage } from './index'

const dirHandle = { getDirectoryHandle: vi.fn() }

function stubOpfs(getDirectory: () => Promise<unknown>, writable = true) {
  vi.stubGlobal('navigator', { storage: { getDirectory, persist: vi.fn(async () => true) } })
  class FakeFileHandle {}
  if (writable) (FakeFileHandle.prototype as Record<string, unknown>).createWritable = () => {}
  vi.stubGlobal('FileSystemFileHandle', FakeFileHandle)
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})
afterEach(() => vi.unstubAllGlobals())

async function backend(): Promise<'opfs' | 'idb'> {
  const s = await openStorage()
  await s.write({ id: 'a', title: 'A', modified: 1 }, 't')
  return dirHandle.getDirectoryHandle.mock.calls.length > 0 ? 'opfs' : 'idb'
}

it('chooses OPFS when available', async () => {
  dirHandle.getDirectoryHandle.mockReset()
  dirHandle.getDirectoryHandle.mockRejectedValue(new Error('stop'))
  stubOpfs(async () => dirHandle)
  const s = await openStorage()
  await expect(s.write({ id: 'a', title: 'A', modified: 1 }, 't')).rejects.toThrow('stop')
  expect(dirHandle.getDirectoryHandle).toHaveBeenCalled()
})

it('chooses IndexedDB when createWritable is absent', async () => {
  dirHandle.getDirectoryHandle.mockReset()
  stubOpfs(async () => dirHandle, false)
  expect(await backend()).toBe('idb')
})

it('falls back to IndexedDB when getDirectory rejects', async () => {
  dirHandle.getDirectoryHandle.mockReset()
  stubOpfs(() => Promise.reject(new DOMException('blocked', 'SecurityError')))
  expect(await backend()).toBe('idb')
})

it('rejects with unavailable when neither exists', async () => {
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('indexedDB', undefined)
  await expect(openStorage()).rejects.toMatchObject({ code: 'unavailable' })
})

it('survives persist() throwing or navigator.storage missing', async () => {
  vi.stubGlobal('navigator', {
    storage: {
      persist: () => {
        throw new Error('x')
      },
    },
  })
  await expect(openStorage()).resolves.toBeDefined()
  vi.stubGlobal('navigator', {})
  await expect(openStorage()).resolves.toBeDefined()
})
