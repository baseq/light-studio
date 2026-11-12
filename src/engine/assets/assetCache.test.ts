import * as THREE from 'three'
import { clayMaterialFor } from '../clay'
import { AssetError, createAssetCache } from './assetCache'
import { makeHdr } from './hdriTestData'

const ID = 'a'.repeat(64)

/** A scene with one mesh whose geometry, material and texture all have spies. */
function fakeScene() {
  const geometry = new THREE.BoxGeometry(1, 2, 3)
  const texture = new THREE.Texture()
  const material = new THREE.MeshStandardMaterial({ map: texture })
  const spies = { geometry: vi.spyOn(geometry, 'dispose'), material: vi.spyOn(material, 'dispose'), texture: vi.spyOn(texture, 'dispose') }
  const scene = new THREE.Group()
  scene.add(new THREE.Mesh(geometry, material))
  return { scene, geometry, spies }
}

function setup(over: { getBlob?: () => Promise<Blob>; parseModel?: () => Promise<THREE.Object3D> } = {}) {
  const fake = fakeScene()
  const getBlob = vi.fn(over.getBlob ?? (() => Promise.resolve(new Blob([new Uint8Array(4)]))))
  const parseModel = vi.fn(over.parseModel ?? (() => Promise.resolve(fake.scene)))
  return { fake, getBlob, parseModel, cache: createAssetCache({ getBlob, parseModel }) }
}

it('loads once for concurrent acquires', async () => {
  const { cache, parseModel, getBlob } = setup()
  const [a, b] = await Promise.all([cache.acquireModel(ID), cache.acquireModel(ID)])
  expect(parseModel).toHaveBeenCalledTimes(1)
  expect(getBlob).toHaveBeenCalledTimes(1)
  expect(a).toBe(b)
  expect(cache.stats()).toEqual({ models: 1, references: 2 })
})

it('reports the template size in metres and builds a bounds tree per geometry', async () => {
  const { cache, fake } = setup()
  const t = await cache.acquireModel(ID)
  t.size.toArray().forEach((v, i) => expect(v).toBeCloseTo([1, 2, 3][i]!, 5))
  expect(fake.geometry.boundsTree).toBeDefined()
})

it('disposes only when the last reference is released', async () => {
  const { cache, fake } = setup()
  await cache.acquireModel(ID)
  await cache.acquireModel(ID)
  cache.releaseModel(ID)
  expect(fake.spies.geometry).not.toHaveBeenCalled()
  expect(cache.stats()).toEqual({ models: 1, references: 1 })
  cache.releaseModel(ID)
  expect(fake.spies.geometry).toHaveBeenCalledTimes(1)
  expect(fake.spies.material).toHaveBeenCalledTimes(1)
  expect(fake.spies.texture).toHaveBeenCalledTimes(1)
  expect(fake.geometry.boundsTree).toBeFalsy()
  expect(cache.stats()).toEqual({ models: 0, references: 0 })
})

it('disposing a template also disposes the clay twins of its materials, once, and not the shared map', async () => {
  const { cache, fake } = setup()
  const t = await cache.acquireModel(ID)
  const original = (t.scene.children[0] as THREE.Mesh).material as THREE.Material
  const twin = clayMaterialFor(original)
  const twinDispose = vi.spyOn(twin, 'dispose')
  cache.releaseModel(ID)
  expect(twinDispose).toHaveBeenCalledTimes(1)
  expect(fake.spies.texture).toHaveBeenCalledTimes(1) // the original's map, freed by the template, not by the twin
  expect(clayMaterialFor(original)).not.toBe(twin) // forgotten
})

it('loads again after everything was released', async () => {
  const { cache, parseModel } = setup()
  await cache.acquireModel(ID)
  cache.releaseModel(ID)
  await cache.acquireModel(ID)
  expect(parseModel).toHaveBeenCalledTimes(2)
})

it('a missing file rejects with code missing and can be retried', async () => {
  let fail = true
  const { cache, getBlob } = setup({ getBlob: () => (fail ? Promise.reject(new Error('not-found')) : Promise.resolve(new Blob([new Uint8Array(4)]))) })
  await expect(cache.acquireModel(ID)).rejects.toMatchObject({ name: 'AssetError', code: 'missing' })
  expect(cache.stats()).toEqual({ models: 0, references: 0 })
  fail = false
  await expect(cache.acquireModel(ID)).resolves.toBeDefined()
  expect(getBlob).toHaveBeenCalledTimes(2)
})

it('unreadable bytes reject with code invalid', async () => {
  const { cache } = setup({ parseModel: () => Promise.reject(new Error('bad')) })
  const e = await cache.acquireModel(ID).catch((x: unknown) => x)
  expect(e).toBeInstanceOf(AssetError)
  expect((e as AssetError).code).toBe('invalid')
})

it('release before the load finishes does not leak', async () => {
  let finish!: (o: THREE.Object3D) => void
  const { cache, fake } = setup({ parseModel: () => new Promise((r) => (finish = r)) })
  const pending = cache.acquireModel(ID)
  cache.releaseModel(ID)
  await vi.waitFor(() => expect(finish).toBeDefined())
  finish(fake.scene)
  await pending
  expect(fake.spies.geometry).toHaveBeenCalledTimes(1)
  expect(fake.spies.texture).toHaveBeenCalledTimes(1)
  expect(cache.stats()).toEqual({ models: 0, references: 0 })
})

it('a remount while loading shares the load and keeps the template', async () => {
  let finish!: (o: THREE.Object3D) => void
  const { cache, fake, parseModel } = setup({ parseModel: () => new Promise((r) => (finish = r)) })
  const first = cache.acquireModel(ID)
  cache.releaseModel(ID)
  const second = cache.acquireModel(ID)
  await vi.waitFor(() => expect(finish).toBeDefined())
  finish(fake.scene)
  await Promise.all([first, second])
  expect(parseModel).toHaveBeenCalledTimes(1)
  expect(fake.spies.geometry).not.toHaveBeenCalled()
  expect(cache.stats()).toEqual({ models: 1, references: 1 })
})

it('releasing an id nobody holds changes nothing', () => {
  const { cache } = setup()
  cache.releaseModel(ID)
  expect(cache.stats()).toEqual({ models: 0, references: 0 })
})

it('disposing a template also frees its own instance buffers', async () => {
  const scene = new THREE.Group()
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial(), 2)
  scene.add(inst)
  const dispose = vi.spyOn(inst, 'dispose')
  const { cache } = setup({ parseModel: () => Promise.resolve(scene) })
  await cache.acquireModel(ID)
  cache.releaseModel(ID)
  expect(dispose).toHaveBeenCalledTimes(1)
})

describe('environments', () => {
  const hdr = () => makeHdr(32, 16, () => [4, 4, 4])
  const builtin = { kind: 'builtin', name: 'sky' } as const
  const stored = { kind: 'asset', assetId: ID } as const

  function envSetup(over: { getBuiltin?: (name: string) => Promise<ArrayBuffer>; getBlob?: () => Promise<Blob> } = {}) {
    const getBuiltin = vi.fn(over.getBuiltin ?? (() => Promise.resolve(hdr())))
    const getBlob = vi.fn(over.getBlob ?? (() => Promise.resolve(new Blob([hdr()]))))
    return { getBuiltin, getBlob, cache: createAssetCache({ getBlob, getBuiltin, parseModel: () => Promise.reject(new Error('no models')) }) }
  }

  it('decodes once for concurrent acquires and reports the image irradiance', async () => {
    const { cache, getBuiltin } = envSetup()
    const [a, b] = await Promise.all([cache.acquireEnvironment(builtin), cache.acquireEnvironment(builtin)])
    expect(getBuiltin).toHaveBeenCalledTimes(1)
    expect(a.texture).toBe(b.texture)
    expect(a.upIrradiance).toBeGreaterThan(Math.PI * 4 * 0.95)
    expect(a.upIrradiance).toBeLessThan(Math.PI * 4 * 1.05)
    expect(cache.environmentStats()).toEqual({ environments: 1, references: 2 })
  })

  it('reads a stored asset through getBlob', async () => {
    const { cache, getBlob, getBuiltin } = envSetup()
    await cache.acquireEnvironment(stored)
    expect(getBlob).toHaveBeenCalledWith(ID)
    expect(getBuiltin).not.toHaveBeenCalled()
  })

  it('disposes the texture only when the last reference is released', async () => {
    const { cache } = envSetup()
    const { texture } = await cache.acquireEnvironment(builtin)
    await cache.acquireEnvironment(builtin)
    const dispose = vi.spyOn(texture, 'dispose')
    cache.releaseEnvironment(builtin)
    expect(dispose).not.toHaveBeenCalled()
    cache.releaseEnvironment(builtin)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(cache.environmentStats()).toEqual({ environments: 0, references: 0 })
  })

  it('disposes a texture nobody wants any more when its load finishes', async () => {
    const { cache } = envSetup()
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')
    const loading = cache.acquireEnvironment(builtin)
    cache.releaseEnvironment(builtin)
    const { texture } = await loading
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(dispose.mock.contexts[0]).toBe(texture)
    expect(cache.environmentStats()).toEqual({ environments: 0, references: 0 })
    dispose.mockRestore()
  })

  it('rejects a file that is not stored as missing, with no reference held', async () => {
    const { cache } = envSetup({ getBlob: () => Promise.reject(new Error('gone')) })
    await expect(cache.acquireEnvironment(stored)).rejects.toMatchObject({ code: 'missing' })
    expect(cache.environmentStats()).toEqual({ environments: 0, references: 0 })
  })

  it('rejects bytes that are not an image as invalid, and an image with no light above the horizon', async () => {
    const bad = envSetup({ getBuiltin: () => Promise.resolve(new TextEncoder().encode('nope').buffer as ArrayBuffer) })
    await expect(bad.cache.acquireEnvironment(builtin)).rejects.toMatchObject({ code: 'invalid' })
    const dark = envSetup({ getBuiltin: () => Promise.resolve(makeHdr(32, 16, () => [0, 0, 0])) })
    await expect(dark.cache.acquireEnvironment(builtin)).rejects.toBeInstanceOf(AssetError)
  })

  it('has no image for source none', async () => {
    const { cache } = envSetup()
    await expect(cache.acquireEnvironment({ kind: 'none' })).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('a blob source that comes and goes', () => {
  const blob = () => Promise.resolve(new Blob([new Uint8Array(4)]))
  const hdr = () => new Blob([makeHdr(32, 16, () => [4, 4, 4])])

  it('says unavailable (not missing) with no source, and bundled environments still load', async () => {
    const cache = createAssetCache({ getBlob: null, parseModel: () => Promise.reject(new Error('unused')), getBuiltin: () => Promise.resolve(makeHdr(32, 16, () => [1, 1, 1])) })
    await expect(cache.acquireModel(ID)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(cache.acquireEnvironment({ kind: 'asset', assetId: ID })).rejects.toMatchObject({ code: 'unavailable' })
    expect(cache.stats()).toEqual({ models: 0, references: 0 })
    await expect(cache.acquireEnvironment({ kind: 'builtin', name: 'sky' })).resolves.toBeDefined()
  })

  it('a lookup made with no source resolves once a source is set, and listeners are told', async () => {
    const fake = fakeScene()
    const cache = createAssetCache({ getBlob: null, parseModel: () => Promise.resolve(fake.scene) })
    const told = vi.fn()
    cache.subscribeSource(told)
    await expect(cache.acquireModel(ID)).rejects.toMatchObject({ code: 'unavailable' })
    cache.setBlobSource(blob)
    expect(told).toHaveBeenCalledTimes(1)
    await expect(cache.acquireModel(ID)).resolves.toBeDefined()
    cache.setBlobSource(blob) // the same source again is no change
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('a loaded model and a loaded environment stay loaded, undisposed, when the source goes away; the last release still disposes', async () => {
    const fake = fakeScene()
    const getBlob = vi.fn((id: string) => (id === ID ? blob() : Promise.resolve(hdr())))
    const cache = createAssetCache({ getBlob, parseModel: () => Promise.resolve(fake.scene) })
    const template = await cache.acquireModel(ID)
    const { texture } = await cache.acquireEnvironment({ kind: 'asset', assetId: 'e'.repeat(64) })
    const textureDispose = vi.spyOn(texture, 'dispose')
    cache.setBlobSource(null)
    expect(fake.spies.geometry).not.toHaveBeenCalled()
    expect(fake.spies.material).not.toHaveBeenCalled()
    expect(textureDispose).not.toHaveBeenCalled()
    expect(cache.stats()).toEqual({ models: 1, references: 1 })
    expect(cache.environmentStats()).toEqual({ environments: 1, references: 1 })
    // Another user of the same ids is served from the cache, with no source needed.
    const calls = getBlob.mock.calls.length
    expect((await cache.acquireModel(ID)).scene).toBe(template.scene)
    expect((await cache.acquireEnvironment({ kind: 'asset', assetId: 'e'.repeat(64) })).texture).toBe(texture)
    expect(getBlob.mock.calls.length).toBe(calls)
    for (let i = 0; i < 2; i++) {
      cache.releaseModel(ID)
      cache.releaseEnvironment({ kind: 'asset', assetId: 'e'.repeat(64) })
    }
    expect(fake.spies.geometry).toHaveBeenCalledTimes(1)
    expect(textureDispose).toHaveBeenCalledTimes(1)
  })
})
