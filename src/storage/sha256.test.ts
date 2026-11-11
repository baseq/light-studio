import { sha256Hex } from './sha256'

const text = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer
const hex = (buf: ArrayBuffer) => crypto.subtle.digest('SHA-256', buf).then((d) => Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join(''))

afterEach(() => vi.unstubAllGlobals())

it('sha256Hex matches the standard vectors with and without crypto.subtle', async () => {
  for (const stub of [false, true]) {
    if (stub) vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    expect(await sha256Hex(text('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(await sha256Hex(new ArrayBuffer(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    // 56 bytes: the padding no longer fits in the same block.
    expect(await sha256Hex(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
  }
})

it('the fallback agrees with crypto.subtle on 1 MiB of zeros and on assorted lengths', async () => {
  const mib = new ArrayBuffer(1024 * 1024)
  const expected = await hex(mib)
  const odd = Array.from({ length: 200 }, (_, i) => new Uint8Array(i).map((_, j) => (i * 31 + j * 7) & 255).buffer as ArrayBuffer)
  const wantOdd = await Promise.all(odd.map(hex))
  vi.stubGlobal('crypto', {})
  expect(await sha256Hex(mib)).toBe(expected)
  expect(await Promise.all(odd.map(sha256Hex))).toEqual(wantOdd)
})
