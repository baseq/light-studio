import { useEffect, useState } from 'react'
import { createOpfsStorage } from '../storage'

async function run(): Promise<void> {
  const s = createOpfsStorage(await navigator.storage.getDirectory())
  const id = 'self-test-' + Date.now()
  const check = (cond: boolean, msg: string) => {
    if (!cond) throw new Error(msg)
  }
  await s.write({ id, title: 'Self test', modified: 1 }, 'v1')
  check((await s.list()).some((x) => x.id === id && x.title === 'Self test'), 'list after write')
  check((await s.read(id)) === 'v1', 'read after write')
  await s.write({ id, title: 'Self test 2', modified: 2 }, 'v2')
  check((await s.read(id)) === 'v2', 'read after overwrite')
  check((await s.list()).filter((x) => x.id === id).length === 1, 'single entry after overwrite')
  await s.remove(id)
  check(!(await s.list()).some((x) => x.id === id), 'list after remove')
  let code = ''
  try {
    await s.read(id)
  } catch (e) {
    code = (e as { code?: string }).code ?? ''
  }
  check(code === 'not-found', 'read after remove should be not-found')
}

export function StorageSelfTest() {
  const [result, setResult] = useState('running')
  useEffect(() => {
    run().then(
      () => setResult('ok'),
      (e: unknown) => setResult(e instanceof Error ? e.message : String(e)),
    )
  }, [])
  return <div data-testid="storage-test-result">{result}</div>
}
