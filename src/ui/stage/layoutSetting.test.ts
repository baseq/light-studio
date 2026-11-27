import { LAYOUT_KEY, readLayoutChoice, switchLayout, writeLayoutChoice } from './layoutSetting'

/** A Storage stand-in over a Map. */
function memoryStorage(entries: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(entries))
  return {
    get length() {
      return m.size
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  }
}

/** A Storage whose every access throws, as Safari's can with site data blocked. */
const throwingStorage = (): Storage =>
  new Proxy({} as Storage, {
    get() {
      return () => {
        throw new DOMException('denied', 'SecurityError')
      }
    },
  })

describe('readLayoutChoice', () => {
  it('?layout=new wins over a stored choice', () => {
    expect(readLayoutChoice('?layout=new', memoryStorage({ [LAYOUT_KEY]: 'classic' }))).toBe('stages')
    expect(readLayoutChoice('?e2e&layout=new', memoryStorage())).toBe('stages')
  })
  it('then the stored choice', () => {
    expect(readLayoutChoice('', memoryStorage({ [LAYOUT_KEY]: 'stages' }))).toBe('stages')
    expect(readLayoutChoice('?e2e', memoryStorage({ [LAYOUT_KEY]: 'classic' }))).toBe('classic')
    expect(readLayoutChoice('?layout=old', memoryStorage({ [LAYOUT_KEY]: 'stages' }))).toBe('stages')
  })
  it('then the classic layout', () => {
    expect(readLayoutChoice('', memoryStorage())).toBe('classic')
    expect(readLayoutChoice('', memoryStorage({ [LAYOUT_KEY]: 'something else' }))).toBe('classic')
  })
  it('with storage unavailable: the URL, else the classic layout', () => {
    expect(readLayoutChoice('', null)).toBe('classic')
    expect(readLayoutChoice('', throwingStorage())).toBe('classic')
    expect(readLayoutChoice('?layout=new', null)).toBe('stages')
    expect(readLayoutChoice('?layout=new', throwingStorage())).toBe('stages')
  })
})

describe('writeLayoutChoice', () => {
  it('stores the choice where readLayoutChoice finds it', () => {
    const s = memoryStorage()
    writeLayoutChoice('stages', s)
    expect(s.getItem(LAYOUT_KEY)).toBe('stages')
    expect(readLayoutChoice('', s)).toBe('stages')
    writeLayoutChoice('classic', s)
    expect(readLayoutChoice('', s)).toBe('classic')
  })
  it('does nothing without storage, and does not throw when storage refuses', () => {
    expect(() => writeLayoutChoice('stages', null)).not.toThrow()
    expect(() => writeLayoutChoice('stages', throwingStorage())).not.toThrow()
  })
})

describe('switchLayout', () => {
  it('stores the choice, takes `layout` out of the address (keeping the rest) and reloads, so the choice takes effect', () => {
    const s = memoryStorage()
    const calls: string[] = []
    const win = {
      location: { href: 'http://host:5173/?e2e&layout=new#x', reload: () => calls.push('reload') },
      history: { state: null, replaceState: (_: unknown, __: string, url: string) => calls.push(`replace ${url}`) },
    }
    switchLayout('classic', s, win)
    expect(s.getItem(LAYOUT_KEY)).toBe('classic')
    expect(calls).toEqual(['replace /?e2e#x', 'reload'])
  })
  it('without storage (or when it refuses), "Use the new layout" puts ?layout=new in the address instead, so the reload still shows it', () => {
    for (const storage of [null, throwingStorage()]) {
      const calls: string[] = []
      const win = { location: { href: 'http://host/?e2e#x', reload: () => calls.push('reload') }, history: { state: null, replaceState: (_: unknown, __: string, url: string) => calls.push(`replace ${url}`) } }
      switchLayout('stages', storage, win)
      expect(calls).toEqual(['replace /?e2e&layout=new#x', 'reload'])
    }
  })
  it('a write that does not stick counts as refused', () => {
    const calls: string[] = []
    const deaf = { ...memoryStorage(), setItem: () => {}, getItem: () => null } as Storage
    const win = { location: { href: 'http://host/', reload: () => calls.push('reload') }, history: { state: null, replaceState: (_: unknown, __: string, url: string) => calls.push(`replace ${url}`) } }
    switchLayout('stages', deaf, win)
    expect(calls).toEqual(['replace /?layout=new', 'reload'])
  })
  it('writeLayoutChoice says whether the choice was stored', () => {
    expect(writeLayoutChoice('stages', memoryStorage())).toBe(true)
    expect(writeLayoutChoice('stages', null)).toBe(false)
    expect(writeLayoutChoice('stages', throwingStorage())).toBe(false)
  })
  it('leaves an address without `layout` as it is', () => {
    const calls: string[] = []
    const win = { location: { href: 'http://host/', reload: () => calls.push('reload') }, history: { state: null, replaceState: () => calls.push('replace') } }
    switchLayout('stages', memoryStorage(), win)
    expect(calls).toEqual(['reload'])
  })
})
