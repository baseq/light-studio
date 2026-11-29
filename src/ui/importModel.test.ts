import * as THREE from 'three'
import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { importModelFile, MAX_MODEL_BYTES, type ImportDeps } from './importModel'
import type { PlacedNode } from '../core/schema/types'

const S = () => useDocumentStore.getState()

async function hash(data: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Stores blobs in a map; `failWith` makes every put reject. */
function fakeAssets() {
  const blobs = new Map<string, Blob>()
  const state: { failWith: unknown } = { failWith: null }
  return {
    blobs,
    state,
    assets: {
      async put(id: string, data: Blob) {
        if (state.failWith) throw state.failWith
        if (!blobs.has(id)) blobs.set(id, data)
      },
      async list() {
        return [...blobs.keys()]
      },
    },
  }
}

const GOOD = 'good model bytes'
function setup() {
  const store = fakeAssets()
  const parseModel = vi.fn(async (data: ArrayBuffer) => {
    if (new TextDecoder().decode(data) !== GOOD && !new TextDecoder().decode(data).startsWith('{"asset"')) throw new Error('not a model')
    return {}
  })
  const deps: ImportDeps = { assets: store.assets, parseModel, hash }
  return { ...store, deps, parseModel }
}

const good = (name = 'chair.glb') => new File([GOOD], name)

beforeEach(() => {
  S().load(createEmptyScene('t', 0))
  S().setReadOnly(false)
  useEditorStore.getState().select(null)
})

/** A GLB container holding just this JSON (no binary chunk). */
function glb(json: unknown): File {
  let text = JSON.stringify(json)
  while (text.length % 4) text += ' '
  const bytes = new TextEncoder().encode(text)
  const out = new Uint8Array(20 + bytes.length)
  const v = new DataView(out.buffer)
  v.setUint32(0, 0x46546c67, true)
  v.setUint32(4, 2, true)
  v.setUint32(8, out.length, true)
  v.setUint32(12, bytes.length, true)
  v.setUint32(16, 0x4e4f534a, true)
  out.set(bytes, 20)
  return new File([out], 'tex.glb')
}

describe('refusals', () => {
  const big = new File([new Uint8Array(1)], 'big.glb')
  Object.defineProperty(big, 'size', { value: MAX_MODEL_BYTES + 1 })
  const gltfExternal = new File([JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'chair.bin', byteLength: 3 }] })], 'chair.gltf')
  const garbage = new File(['not a model at all'], 'junk.glb')
  it.each([
    ['too large', big, 'That file is larger than 200 MB.'],
    ['gltf with externals', gltfExternal, 'That .gltf file refers to other files. Export it as a single .glb file.'],
    ['unparseable', garbage, 'That file could not be read as a 3D model.'],
  ])('refuses a %s file and stores nothing', async (_n, file, message) => {
    const { deps, assets } = setup()
    const r = await importModelFile(file, deps)
    expect(r).toEqual({ ok: false, message })
    expect(await assets.list()).toEqual([])
    expect(Object.keys(S().doc.nodes)).toEqual([])
    expect(Object.keys(S().doc.assets)).toEqual([])
  })

  it('refuses a .gltf that is not JSON', async () => {
    const { deps } = setup()
    expect(await importModelFile(new File(['{'], 'x.gltf'), deps)).toEqual({ ok: false, message: 'That file could not be read as a 3D model.' })
  })

  it('refuses an external uri nested in images as well, but accepts data: uris', async () => {
    const { deps } = setup()
    const ext = new File([JSON.stringify({ asset: {}, images: [{ uri: 'tex.png' }] })], 'a.gltf')
    expect((await importModelFile(ext, deps)).ok).toBe(false)
    const data = new File([JSON.stringify({ asset: {}, images: [{ uri: 'data:image/png;base64,AAAA' }] })], 'b.gltf')
    expect((await importModelFile(data, deps)).ok).toBe(true)
  })

  it('refuses a .glb whose JSON chunk refers to an external file, but accepts embedded data', async () => {
    const { deps, assets } = setup()
    const ext = glb({ asset: { version: '2.0' }, images: [{ uri: 'wood.png' }] })
    expect(await importModelFile(ext, deps)).toEqual({ ok: false, message: 'That .gltf file refers to other files. Export it as a single .glb file.' })
    expect(await assets.list()).toEqual([])
    const embedded = glb({ asset: { version: '2.0' }, images: [{ bufferView: 0, mimeType: 'image/png' }], buffers: [{ byteLength: 4 }] })
    deps.parseModel = async () => ({})
    expect((await importModelFile(embedded, deps)).ok).toBe(true)
  })

  it('does not even read a file over the limit', async () => {
    const { deps, parseModel } = setup()
    const big2 = new File(['x'], 'big.glb')
    Object.defineProperty(big2, 'size', { value: MAX_MODEL_BYTES + 1 })
    await importModelFile(big2, deps)
    expect(parseModel).not.toHaveBeenCalled()
  })

  it('refuses when the scene is read-only', async () => {
    const { deps, assets } = setup()
    S().setReadOnly(true)
    expect((await importModelFile(good(), deps)).ok).toBe(false)
    expect(await assets.list()).toEqual([])
  })
})

it('adds the asset and the node as one undo step, selects it, and keeps the blob on undo', async () => {
  const { deps, assets } = setup()
  const r = await importModelFile(good(), deps)
  expect(r.ok).toBe(true)
  if (!r.ok) return
  const node = S().doc.nodes[r.nodeId]
  expect(node).toMatchObject({ kind: 'model', name: 'chair' })
  const [id] = await assets.list()
  expect(S().doc.assets[id!]).toMatchObject({ id, kind: 'model', name: 'chair.glb', ext: 'glb', bytes: GOOD.length })
  expect(node).toMatchObject({ assetId: id })
  expect(useEditorStore.getState().selectedId).toBe(r.nodeId)
  S().undo()
  expect(S().doc.nodes).toEqual({})
  expect(S().doc.assets).toEqual({})
  expect(S().canUndo).toBe(false)
  expect(await assets.list()).toEqual([id])
})

it('rests the model on the floor using its bounding box', async () => {
  const { deps } = setup()
  const parsed = new THREE.Group()
  parsed.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))) // spans y -0.5 .. 0.5
  deps.parseModel = async () => parsed
  const r = await importModelFile(good(), deps)
  if (!r.ok) throw new Error(r.message)
  expect((S().doc.nodes[r.nodeId] as PlacedNode).transform.position.y).toBeCloseTo(0.5, 5)
})

it('with a floor point (from a ring), stands the model over it, resting on the floor', async () => {
  const { deps } = setup()
  const parsed = new THREE.Group()
  parsed.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
  deps.parseModel = async () => parsed
  const r = await importModelFile(good(), deps, { x: 1, y: 0, z: -2 })
  if (!r.ok) throw new Error(r.message)
  const p = (S().doc.nodes[r.nodeId] as PlacedNode).transform.position
  expect(p.x).toBe(1)
  expect(p.y).toBeCloseTo(0.5, 5)
  expect(p.z).toBe(-2)
})

it('rests a model whose geometry sits above its origin on the floor: the origin goes below y = 0 (M3 Task 5b, review M1)', async () => {
  const { deps } = setup()
  const parsed = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
  mesh.position.y = 0.7 // spans y 0.2 .. 1.2 above the origin
  parsed.add(mesh)
  deps.parseModel = async () => parsed
  const r = await importModelFile(good(), deps)
  if (!r.ok) throw new Error(r.message)
  expect((S().doc.nodes[r.nodeId] as PlacedNode).transform.position.y).toBeCloseTo(-0.2, 5)
})

it('importing the same file twice stores one blob and makes two nodes', async () => {
  const { deps, assets } = setup()
  const a = await importModelFile(good(), deps)
  const b = await importModelFile(good(), deps)
  expect(a.ok && b.ok).toBe(true)
  expect(await assets.list()).toHaveLength(1)
  expect(Object.keys(S().doc.nodes)).toHaveLength(2)
  expect(Object.keys(S().doc.assets)).toHaveLength(1)
})

it('reports a full disk and adds nothing', async () => {
  const { deps, state } = setup()
  state.failWith = Object.assign(new Error('Storage quota exceeded'), { code: 'quota' })
  const r = await importModelFile(good(), deps)
  expect(r).toEqual({ ok: false, message: 'There is not enough storage space for that file.' })
  expect(S().doc.nodes).toEqual({})
  expect(S().doc.assets).toEqual({})
})

it('reports any other storage failure without adding anything', async () => {
  const { deps, state } = setup()
  state.failWith = new Error('boom')
  const r = await importModelFile(good(), deps)
  expect(r).toEqual({ ok: false, message: 'That file could not be saved.' })
  expect(S().doc.nodes).toEqual({})
})

it('adds nothing when another scene is loaded while the file is being read', async () => {
  const { deps } = setup()
  const other = createEmptyScene('other', 0)
  deps.parseModel = async () => {
    S().load(other)
    return {}
  }
  const r = await importModelFile(good(), deps)
  expect(r).toEqual({ ok: false, message: 'The scene changed while the file was being read. Nothing was imported.' })
  expect(S().doc).toBe(other)
  expect(S().canUndo).toBe(false)
})

it('adds nothing when another scene is loaded while the file is being stored', async () => {
  const { deps, assets } = setup()
  const other = createEmptyScene('other', 0)
  const put = assets.put
  deps.assets = {
    async put(id, data) {
      await put(id, data)
      S().load(other)
    },
  }
  const r = await importModelFile(good(), deps)
  expect(r).toEqual({ ok: false, message: 'The scene changed while the file was being read. Nothing was imported.' })
  expect(S().doc).toBe(other)
  expect(S().doc.nodes).toEqual({})
  expect(S().doc.assets).toEqual({})
})

it('records a self-contained .gltf by its own name, with ext naming the glTF loader family', async () => {
  const { deps } = setup()
  const r = await importModelFile(new File([JSON.stringify({ asset: { version: '2.0' } })], 'lamp.gltf'), deps)
  if (!r.ok) throw new Error(r.message)
  const id = (S().doc.nodes[r.nodeId] as { assetId: string }).assetId
  expect(S().doc.assets[id]).toMatchObject({ kind: 'model', name: 'lamp.gltf', ext: 'glb' })
})
