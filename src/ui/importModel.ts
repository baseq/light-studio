import * as THREE from 'three'
import { addAsset, addNode } from '../core/scene/edit'
import { createModel } from '../core/schema/factory'
import { disposeObject3D } from '../engine/assets/assetCache'
import { getObject, SCENE_ROOT_ID } from '../engine/objectRegistry'
import { dropHeight } from '../engine/placement'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'

export const MAX_MODEL_BYTES = 200 * 1024 * 1024

export type ImportResult = { ok: true; nodeId: string } | { ok: false; message: string }

/** The part of the app's asset storage an import needs. (ui/ may not import storage/, so this is stated structurally.) */
export type ImportAssets = { put(id: string, data: Blob): Promise<void> }

export type ImportDeps = {
  assets: ImportAssets
  /** Resolves with the parsed scene graph; rejects when the bytes are not a readable model. */
  parseModel(data: ArrayBuffer): Promise<unknown>
  /** Lowercase hex SHA-256 of the bytes. */
  hash(data: ArrayBuffer): Promise<string>
}

const MESSAGES = {
  tooLarge: 'That file is larger than 200 MB.',
  externals: 'That .gltf file refers to other files. Export it as a single .glb file.',
  unreadable: 'That file could not be read as a 3D model.',
  noSpace: 'There is not enough storage space for that file.',
  notSaved: 'That file could not be saved.',
  readOnly: 'This scene cannot be changed right now.',
  sceneChanged: 'The scene changed while the file was being read. Nothing was imported.',
} as const

const fail = (message: string): ImportResult => ({ ok: false, message })

/** True if any `uri` anywhere in the glTF JSON is not an inline data: URI. */
function refersToOtherFiles(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(refersToOtherFiles)
  if (typeof node !== 'object' || node === null) return false
  return Object.entries(node).some(([k, v]) => (k === 'uri' && typeof v === 'string' ? !v.startsWith('data:') : refersToOtherFiles(v)))
}

const GLB_MAGIC = 0x46546c67 // "glTF"
const GLB_JSON_CHUNK = 0x4e4f534a // "JSON"

/**
 * The glTF JSON of a .gltf (text) or of a .glb (its first, JSON, chunk). null when the bytes are neither, which the
 * model parser then judges; 'unreadable' when it is one of them but its JSON cannot be read.
 */
function readGltfJson(data: ArrayBuffer, isGltf: boolean): unknown {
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

const isQuota = (e: unknown) => typeof e === 'object' && e !== null && ((e as { code?: unknown }).code === 'quota' || (e as { name?: unknown }).name === 'QuotaExceededError')

const isObject3D = (o: unknown): o is THREE.Object3D => typeof o === 'object' && o !== null && (o as THREE.Object3D).isObject3D === true

const stripExtension = (name: string) => name.replace(/\.[^./\\]*$/, '').trim()

/**
 * Parses the file first (so an unreadable one leaves nothing behind), then stores it and adds it to the scene in one
 * history entry, resting on the floor or the surface below. Nothing that can fail sits between the store and the edit.
 */
export async function importModelFile(file: File, deps: ImportDeps): Promise<ImportResult> {
  const docs = useDocumentStore.getState()
  if (docs.readOnly) return fail(MESSAGES.readOnly)
  // The scene this import is for. If another one is loaded meanwhile, nothing is added to it (the stored blob, if any, is collected later).
  const generation = docs.loadGeneration()
  if (file.size > MAX_MODEL_BYTES) return fail(MESSAGES.tooLarge)

  let data: ArrayBuffer
  try {
    data = await file.arrayBuffer()
  } catch {
    return fail(MESSAGES.unreadable)
  }
  const json = readGltfJson(data, /\.gltf$/i.test(file.name))
  if (json === 'unreadable') return fail(MESSAGES.unreadable)
  if (json !== null && refersToOtherFiles(json)) return fail(MESSAGES.externals)

  let parsed: unknown
  let id: string
  try {
    parsed = await deps.parseModel(data)
    id = await deps.hash(data)
  } catch {
    return fail(MESSAGES.unreadable)
  }

  // The model rests where it will be added: at the origin, so its box is already in place.
  let dy = 0
  if (isObject3D(parsed)) {
    dy = dropHeight(parsed, getObject(SCENE_ROOT_ID) ?? new THREE.Group())
    disposeObject3D(parsed)
  }

  const node = createModel(id, stripExtension(file.name) || 'Model')
  node.transform.position.y = dy
  try {
    await deps.assets.put(id, new Blob([data]))
  } catch (e) {
    return fail(isQuota(e) ? MESSAGES.noSpace : MESSAGES.notSaved)
  }
  // Back to back with the store: an orphan blob is collected after a day, but there is no reason to leave one.
  if (useDocumentStore.getState().loadGeneration() !== generation) return fail(MESSAGES.sceneChanged)
  if (useDocumentStore.getState().readOnly) return fail(MESSAGES.readOnly)
  docs.apply((d) => {
    // `ext` names the loader family (glTF), not the file extension: a self-contained .gltf is recorded as 'glb' too (see AssetEntrySchema).
    addAsset(d, { id, kind: 'model', name: file.name, ext: 'glb', bytes: file.size })
    addNode(d, node)
  })
  useEditorStore.getState().select(node.id)
  return { ok: true, nodeId: node.id }
}
