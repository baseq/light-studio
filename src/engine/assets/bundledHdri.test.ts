import { readFileSync, statSync } from 'node:fs'
import { decodeHdri, hdriTexture } from './hdri'

type Entry = { name: string; label: string; file: string; defaultLux: number }
const manifest = JSON.parse(readFileSync('public/hdri/manifest.json', 'utf8')) as Entry[]

it('lists the three bundled HDRIs with their default illuminance, and no photometric value of its own', () => {
  expect(manifest.map((m) => [m.name, m.defaultLux])).toEqual([
    ['interior', 300],
    ['overcast', 10000],
    ['sunny', 100000],
  ])
  for (const m of manifest) expect(Object.keys(m).sort()).toEqual(['defaultLux', 'file', 'label', 'name'])
})

describe.each(manifest)('bundled HDRI $name', (entry) => {
  const bytes = readFileSync(`public/hdri/${entry.file}`)
  it('is smaller than the 2 MiB the service worker precaches by default', () => {
    expect(statSync(`public/hdri/${entry.file}`).size).toBeLessThan(2 * 1024 * 1024)
  })

  it('decodes to a texture without clipping', () => {
    const { clipped, upIrradiance } = hdriTexture(decodeHdri(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer))
    expect(clipped).toBe(false)
    expect(upIrradiance).toBeGreaterThan(0)
  })
})
