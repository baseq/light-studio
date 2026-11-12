import { readFileSync, statSync } from 'node:fs'
import { decodeHdri, hdriUpIrradiance } from './hdri'

type Entry = { name: string; label: string; file: string; upIrradiance: number }
const manifest = JSON.parse(readFileSync('public/hdri/manifest.json', 'utf8')) as Entry[]

it('lists the three bundled HDRIs', () => {
  expect(manifest.map((m) => m.name)).toEqual(['interior', 'overcast', 'sunny'])
})

describe.each(manifest)('bundled HDRI $name', (entry) => {
  it('is smaller than the 2 MiB the service worker precaches by default', () => {
    expect(statSync(`public/hdri/${entry.file}`).size).toBeLessThan(2 * 1024 * 1024)
  })

  it('has the upIrradiance the manifest says (regenerate with npm run hdri-manifest)', () => {
    const bytes = readFileSync(`public/hdri/${entry.file}`)
    const image = decodeHdri(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    const actual = hdriUpIrradiance(image)
    expect(Math.abs(actual - entry.upIrradiance) / entry.upIrradiance).toBeLessThan(1e-3)
  })
})
