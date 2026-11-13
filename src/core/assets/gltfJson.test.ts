import { describe, expect, it } from 'vitest'
import { gltfUsesExtension, readGltfJson } from './gltfJson'

function glb(json: object): ArrayBuffer {
  let text = JSON.stringify(json)
  while (text.length % 4 !== 0) text += ' '
  const body = new TextEncoder().encode(text)
  const out = new ArrayBuffer(20 + body.length)
  const v = new DataView(out)
  v.setUint32(0, 0x46546c67, true)
  v.setUint32(4, 2, true)
  v.setUint32(8, out.byteLength, true)
  v.setUint32(12, body.length, true)
  v.setUint32(16, 0x4e4f534a, true)
  new Uint8Array(out, 20).set(body)
  return out
}
const text = (s: string) => new TextEncoder().encode(s).buffer

describe('glTF JSON', () => {
  it('reads the JSON chunk of a .glb and the text of a .gltf', () => {
    expect(readGltfJson(glb({ asset: { version: '2.0' } }), false)).toEqual({ asset: { version: '2.0' } })
    expect(readGltfJson(text('{"asset":{"version":"2.0"}}'), true)).toEqual({ asset: { version: '2.0' } })
  })
  it('null for bytes that are neither; unreadable for a broken one', () => {
    expect(readGltfJson(text('hello'), false)).toBeNull()
    expect(readGltfJson(text('{not json'), true)).toBe('unreadable')
  })
  it('says whether an extension is used, false for anything unreadable', () => {
    expect(gltfUsesExtension(glb({ extensionsUsed: ['KHR_texture_basisu'] }), 'KHR_texture_basisu')).toBe(true)
    expect(gltfUsesExtension(glb({ extensionsUsed: ['KHR_draco_mesh_compression'] }), 'KHR_texture_basisu')).toBe(false)
    expect(gltfUsesExtension(glb({}), 'KHR_texture_basisu')).toBe(false)
    expect(gltfUsesExtension(text('nothing'), 'KHR_texture_basisu')).toBe(false)
  })
})
