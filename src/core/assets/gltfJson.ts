/** Reading a glTF file's JSON without parsing the model: pure, for the import checks and the loader. */

const GLB_MAGIC = 0x46546c67 // "glTF"
const GLB_JSON_CHUNK = 0x4e4f534a // "JSON"

/**
 * The glTF JSON of a .gltf (text) or of a .glb (its first, JSON, chunk). null when the bytes are neither, which the
 * model parser then judges; 'unreadable' when it is one of them but its JSON cannot be read.
 */
export function readGltfJson(data: ArrayBuffer, isGltf: boolean): unknown {
  let text: string
  if (data.byteLength >= 20 && new DataView(data).getUint32(0, true) === GLB_MAGIC) {
    const view = new DataView(data)
    const length = view.getUint32(12, true)
    if (view.getUint32(16, true) !== GLB_JSON_CHUNK || 20 + length > data.byteLength) return 'unreadable'
    text = new TextDecoder().decode(new Uint8Array(data, 20, length))
  } else if (isGltf) {
    text = new TextDecoder().decode(data)
  } else {
    return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return 'unreadable'
  }
}


/** Whether a .glb or .gltf (its bytes) declares the extension `name` in `extensionsUsed`. */
export function gltfUsesExtension(data: ArrayBuffer, name: string): boolean {
  const json = readGltfJson(data, true)
  if (typeof json !== 'object' || json === null) return false
  const used = (json as { extensionsUsed?: unknown }).extensionsUsed
  return Array.isArray(used) && used.includes(name)
}
