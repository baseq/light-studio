import { acquireSceneLock } from './sceneLock'

function stubLocks() {
  const held = new Set<string>()
  const locks = {
    async request(
      name: string,
      _opts: { ifAvailable: boolean },
      cb: (lock: object | null) => Promise<void> | undefined,
    ) {
      if (held.has(name)) return cb(null)
      held.add(name)
      try {
        await cb({ name })
      } finally {
        held.delete(name)
      }
    },
  }
  vi.stubGlobal('navigator', { locks })
}

afterEach(() => vi.unstubAllGlobals())

it('grants the first holder and refuses the second until release', async () => {
  stubLocks()
  const a = await acquireSceneLock('s')
  const b = await acquireSceneLock('s')
  expect(a.held).toBe(true)
  expect(b.held).toBe(false)
  a.release()
  a.release()
  await Promise.resolve()
  const c = await acquireSceneLock('s')
  expect(c.held).toBe(true)
  expect((await acquireSceneLock('s')).held).toBe(false)
})

it('treats a missing Web Locks API as held', async () => {
  vi.stubGlobal('navigator', {})
  expect((await acquireSceneLock('s')).held).toBe(true)
})
