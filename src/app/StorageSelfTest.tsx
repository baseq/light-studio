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

async function run(backend: 'opfs' | 'idb'): Promise<void> {
  const { scenes: s, assets: a }: AppStorage =
    backend === 'idb'
      ? { scenes: createIdbStorage(), assets: createIdbAssets() }
      : await navigator.storage.getDirectory().then((root) => ({ scenes: createOpfsStorage(root), assets: createOpfsAssets(root) }))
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
    run(backend).then(
      () => setResult('ok'),
      (e: unknown) => setResult(e instanceof Error ? e.message : String(e)),
    )
  }, [])
  return <div data-testid="storage-test-result">{result}</div>
}
