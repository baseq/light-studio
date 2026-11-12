// Writes e2e/fixtures/cube.glb, cube-draco.glb, cube-red.glb and broken.glb. Run with `npm run fixtures`; see e2e/fixtures/README.md.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import { KHRDracoMeshCompression } from '@gltf-transform/extensions'
import { draco } from '@gltf-transform/functions'
import draco3d from 'draco3dgltf'

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../e2e/fixtures')

/** A 1 m cube centred on its own origin, 24 vertices (flat normals) so Draco has something to compress. */
function cubeDocument(name = 'grey', colour = [0.8, 0.8, 0.8, 1]) {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const positions = []
  const normals = []
  const indices = []
  const faces = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ]
  for (const [n, u, v] of faces) {
    const base = positions.length / 3
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      for (let i = 0; i < 3; i++) positions.push((n[i] + a * u[i] + b * v[i]) / 2)
      normals.push(...n)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(doc.createMaterial(name).setBaseColorFactor(colour).setRoughnessFactor(0.6).setMetallicFactor(0))
  const mesh = doc.createMesh('cube').addPrimitive(prim)
  doc.createScene('scene').addChild(doc.createNode('cube').setMesh(mesh))
  return doc
}

const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule(), 'draco3d.decoder': await draco3d.createDecoderModule() })

const plain = Buffer.from(await io.writeBinary(cubeDocument()))
writeFileSync(path.join(out, 'cube.glb'), plain)

const compressed = cubeDocument()
await compressed.transform(draco())
writeFileSync(path.join(out, 'cube-draco.glb'), Buffer.from(await io.writeBinary(compressed)))

// The same cube in saturated red, so a test can tell a model's own colour from Clay's neutral grey.
writeFileSync(path.join(out, 'cube-red.glb'), Buffer.from(await io.writeBinary(cubeDocument('red', [0.8, 0.05, 0.05, 1]))))

writeFileSync(path.join(out, 'broken.glb'), plain.subarray(0, 64))
