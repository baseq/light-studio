// Writes public/hdri/manifest.json: for each bundled HDRI, the horizontal illuminance (upIrradiance) of its image,
// computed with the same function the app uses (src/core/light/irradiance.ts, loaded through Node's TypeScript support).
// Run: npm run hdri-manifest
import { readFileSync, writeFileSync } from 'node:fs'
import { FloatType } from 'three'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { upIrradianceOfEquirect } from '../src/core/light/irradiance.ts'

const BUNDLED = [
  { name: 'interior', label: 'Interior' },
  { name: 'overcast', label: 'Overcast sky' },
  { name: 'sunny', label: 'Sunny sky' },
]

const dir = new URL('../public/hdri/', import.meta.url)
const manifest = BUNDLED.map(({ name, label }) => {
  const file = `${name}.hdr`
  const bytes = readFileSync(new URL(file, dir))
  // The Radiance loader returns rows top first, so row 0 is the zenith, as upIrradianceOfEquirect expects.
  const image = new HDRLoader().setDataType(FloatType).parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  return { name, label, file, upIrradiance: upIrradianceOfEquirect(image.data, image.width, image.height, 4) }
})
writeFileSync(new URL('manifest.json', dir), JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest.map((m) => `${m.name}: ${m.upIrradiance.toFixed(3)}`).join('\n'))
