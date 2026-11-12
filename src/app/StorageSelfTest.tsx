import { useEffect, useState } from 'react'
import { createIdbAssets, createIdbStorage, createOpfsAssets, createOpfsStorage, sha256Hex, type AppStorage } from '../storage'

const check = (cond: boolean, msg: string) => {
  if (!cond) throw new Error(msg)
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return (e as { code?: string }).code ?? ''
  }
  return ''
}

/**
 * Where the self-test works: an OPFS directory and two IndexedDB databases the app never reads, so a run (or an interrupted one) cannot touch
 * the user's scenes or blobs, or leave anything that stops asset collection. Each is cleared before a run and removed after it.
 */
export const SELF_TEST_DIRECTORY = 'light-studio-self-test'
const SELF_TEST_DATABASES = { scenes: 'light-studio-self-test', assets: 'light-studio-self-test-assets' } as const

const deleteDatabase = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name)
    r.onsuccess = () => resolve()
    r.onerror = () => reject(r.error ?? new Error(`Could not delete ${name}`))
    r.onblocked = () => resolve() // another tab still has it open: it is deleted when that closes, and the app never reads it meanwhile
  })

async function removeDirectory(root: FileSystemDirectoryHandle): Promise<void> {
  try {
    await root.removeEntry(SELF_TEST_DIRECTORY, { recursive: true })
  } catch (e) {
    if ((e as { name?: unknown }).name !== 'NotFoundError') throw e
  }
}

/** Round-trips scenes and asset blobs through the chosen backend, in storage of its own (see SELF_TEST_DIRECTORY). Rejects naming the failed check. */
export async function runStorageSelfTest(backend: 'opfs' | 'idb', given?: FileSystemDirectoryHandle): Promise<void> {
  if (backend === 'idb') {
    await Promise.all(Object.values(SELF_TEST_DATABASES).map(deleteDatabase))
    const scenes = createIdbStorage(SELF_TEST_DATABASES.scenes)
    const assets = createIdbAssets(Date.now, SELF_TEST_DATABASES.assets)
    try {
      await roundTrip({ scenes, assets })
    } finally {
      await Promise.allSettled([scenes.close(), assets.close()]) // an open connection would hold the deletion back
      await Promise.all(Object.values(SELF_TEST_DATABASES).map(deleteDatabase))
    }
    return
  }
  const root = given ?? (await navigator.storage.getDirectory())
  await removeDirectory(root)
  try {
    const own = await root.getDirectoryHandle(SELF_TEST_DIRECTORY, { create: true })
    await roundTrip({ scenes: createOpfsStorage(own), assets: createOpfsAssets(own) })
  } finally {
    await removeDirectory(root)
  }
}

async function roundTrip({ scenes: s, assets: a }: AppStorage): Promise<void> {
  const id = 'self-test-' + Date.now()
  await s.write({ id, title: 'Self test', modified: 1 }, 'v1')
  check((await s.list()).some((x) => x.id === id && x.title === 'Self test'), 'list after write')
  check((await s.read(id)) === 'v1', 'read after write')
  await s.write({ id, title: 'Self test 2', modified: 2 }, 'v2')
  check((await s.read(id)) === 'v2', 'read after overwrite')
  check((await s.list()).filter((x) => x.id === id).length === 1, 'single entry after overwrite')
  await s.remove(id)
  check(!(await s.list()).some((x) => x.id === id), 'list after remove')
  check((await codeOf(s.read(id))) === 'not-found', 'read after remove should be not-found')

  // Asset blobs: content-addressed, stored once, removed on request.
  const bytes = new Uint8Array([1, 2, 3, 4, 5, Date.now() & 255])
  const assetId = await sha256Hex(bytes.buffer)
  await a.put(assetId, new Blob([bytes]))
  await a.put(assetId, new Blob(['ignored: already stored']))
  check(await a.has(assetId), 'has after put')
  check(Math.abs((await a.storedAt(assetId)) - Date.now()) < 60_000, 'storedAt after put')
  check((await a.list()).includes(assetId), 'asset listed')
  const back = new Uint8Array(await (await a.get(assetId)).arrayBuffer())
  check(back.length === bytes.length && back.every((v, i) => v === bytes[i]), 'asset bytes after put')
  await a.remove(assetId)
  await a.remove(assetId)
  check(!(await a.has(assetId)), 'has after remove')
  check((await codeOf(a.get(assetId))) === 'not-found', 'asset get after remove should be not-found')
}

export function StorageSelfTest() {
  const [result, setResult] = useState('running')
  useEffect(() => {
    const backend = new URLSearchParams(window.location.search).get('backend') === 'idb' ? 'idb' : 'opfs'
    runStorageSelfTest(backend).then(
      () => setResult('ok'),
      (e: unknown) => setResult(e instanceof Error ? e.message : String(e)),
    )
  }, [])
  return <div data-testid="storage-test-result">{result}</div>
}
