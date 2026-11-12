// Writes e2e/fixtures/cube.glb, cube-draco.glb, cube-meshopt.glb, cube-ktx2.glb, cube-red.glb, mask-quad.glb and broken.glb. Run with `npm run fixtures`; see e2e/fixtures/README.md.
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions'
import { draco, meshopt } from '@gltf-transform/functions'
import draco3d from 'draco3dgltf'
import { encodeToKTX2 } from 'ktx2-encoder'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../e2e/fixtures')

/**
 * A 1 m cube centred on its own origin, 24 vertices (flat normals) so Draco has something to compress. With `uv`, each face also maps
 * the whole texture (texture coordinates).
 */
function cubeDocument(name = 'grey', colour = [0.8, 0.8, 0.8, 1], uv = false) {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const positions = []
  const normals = []
  const uvs = []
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
      uvs.push((a + 1) / 2, (1 - b) / 2)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)).setBuffer(buffer))
  if (uv) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buffer))
  prim
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(doc.createMaterial(name).setBaseColorFactor(colour).setRoughnessFactor(0.6).setMetallicFactor(0))
  const mesh = doc.createMesh('cube').addPrimitive(prim)
  doc.createScene('scene').addChild(doc.createNode('cube').setMesh(mesh))
  return doc
}

/** A PNG, 32 x 32, the left half opaque red and the right half fully transparent (written by hand: no image library). */
function halfRedPng() {
  const n = 32
  const raw = Buffer.alloc(n * (1 + n * 4))
  for (let y = 0; y < n; y++) {
    const row = y * (1 + n * 4)
    for (let x = 0; x < n; x++) raw.set(x < n / 2 ? [220, 20, 20, 255] : [220, 20, 20, 0], row + 1 + x * 4)
  }
  const crcTable = Array.from({ length: 256 }, (_, i) => {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(8 + data.length + 4)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), 8 + data.length)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(n, 0)
  header.writeUInt32BE(n, 4)
  header.set([8, 6, 0, 0, 0], 8) // 8 bit, RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/**
 * The cube with a white material and a 16 x 16 saturated red base-colour texture stored as KTX2 (Basis Universal ETC1S, the format
 * three's KTX2Loader transcodes with the Basis transcoder), so the cube is red only when the texture was transcoded.
 */
async function ktx2CubeDocument() {
  const doc = cubeDocument('ktx2', [1, 1, 1, 1], true)
  const n = 16
  const rgba = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) rgba.set([220, 20, 20, 255], i * 4)
  // The encoder takes an encoded image and a decoder for it; the pixels are made here, so the "decoder" hands them over as they are.
  const ktx2 = await encodeToKTX2(new Uint8Array(0), { isUASTC: false, generateMipmap: false, imageDecoder: async () => ({ width: n, height: n, data: rgba }) })
  const texture = doc.createTexture('red').setImage(ktx2).setMimeType('image/ktx2')
  doc.getRoot().listMaterials()[0].setBaseColorTexture(texture)
  doc.createExtension(KHRTextureBasisu).setRequired(true)
  return doc
}

/**
 * A 1 m square in the XY plane, centred on its origin, with a glTF MASK material (cut-off 0.5): its base-colour texture is opaque red
 * on the left half (x < 0) and transparent on the right half, so the right half is a hole. Nearest filtering keeps the edge sharp.
 */
function maskQuadDocument() {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const texture = doc.createTexture('half-red').setImage(halfRedPng()).setMimeType('image/png')
  const material = doc.createMaterial('mask').setBaseColorTexture(texture).setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true).setRoughnessFactor(0.6).setMetallicFactor(0)
  material.getBaseColorTextureInfo().setMagFilter(9728).setMinFilter(9728) // 9728 = NEAREST
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0])))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])))
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])))
    .setIndices(accessor('SCALAR', new Uint16Array([0, 1, 2, 0, 2, 3])))
    .setMaterial(material)
  doc.createScene('scene').addChild(doc.createNode('mask-quad').setMesh(doc.createMesh('mask-quad').addPrimitive(prim)))
  return doc
}

await MeshoptEncoder.ready
await MeshoptDecoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.encoder': await draco3d.createEncoderModule(),
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'meshopt.encoder': MeshoptEncoder,
    'meshopt.decoder': MeshoptDecoder,
  })

const plain = Buffer.from(await io.writeBinary(cubeDocument()))
writeFileSync(path.join(out, 'cube.glb'), plain)

const compressed = cubeDocument()
await compressed.transform(draco())
writeFileSync(path.join(out, 'cube-draco.glb'), Buffer.from(await io.writeBinary(compressed)))

const meshoptCube = cubeDocument()
await meshoptCube.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
writeFileSync(path.join(out, 'cube-meshopt.glb'), Buffer.from(await io.writeBinary(meshoptCube)))

writeFileSync(path.join(out, 'cube-ktx2.glb'), Buffer.from(await io.writeBinary(await ktx2CubeDocument())))

// The same cube in saturated red, so a test can tell a model's own colour from Clay's neutral grey.
writeFileSync(path.join(out, 'cube-red.glb'), Buffer.from(await io.writeBinary(cubeDocument('red', [0.8, 0.05, 0.05, 1]))))

writeFileSync(path.join(out, 'mask-quad.glb'), Buffer.from(await io.writeBinary(maskQuadDocument())))

writeFileSync(path.join(out, 'broken.glb'), plain.subarray(0, 64))
