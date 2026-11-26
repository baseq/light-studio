import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The loaders are stubbed: the test is about when a parse starts, not about decoding.
const calls = vi.hoisted(() => ({ parse: 0, detect: 0 }))
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    setDRACOLoader() {
      return this
    }
    setMeshoptDecoder() {
      return this
    }
    setKTX2Loader() {
      return this
    }
    parse(_data: ArrayBuffer, _path: string, onLoad: (r: { scene: object }) => void) {
      calls.parse++
      onLoad({ scene: { isObject3D: true } })
    }
  },
}))
vi.mock('three/examples/jsm/loaders/KTX2Loader.js', () => ({
  KTX2Loader: class {
    setTranscoderPath() {
      return this
    }
    detectSupport() {
      calls.detect++
      return this
    }
  },
}))
vi.mock('three/examples/jsm/loaders/DRACOLoader.js', () => ({
  DRACOLoader: class {
    setDecoderPath() {
      return this
    }
  },
}))
vi.mock('three/examples/jsm/libs/meshopt_decoder.module.js', () => ({ MeshoptDecoder: {} }))

/** A minimal GLB (header and JSON chunk) whose JSON says which extensions it uses. */
function glb(extensionsUsed: string[]): ArrayBuffer {
  let json = JSON.stringify({ asset: { version: '2.0' }, extensionsUsed })
  while (json.length % 4 !== 0) json += ' '
  const body = new TextEncoder().encode(json)
  const out = new ArrayBuffer(12 + 8 + body.length)
  const v = new DataView(out)
  v.setUint32(0, 0x46546c67, true) // 'glTF'
  v.setUint32(4, 2, true)
  v.setUint32(8, out.byteLength, true)
  v.setUint32(12, body.length, true)
  v.setUint32(16, 0x4e4f534a, true) // 'JSON'
  new Uint8Array(out, 20).set(body)
  return out
}

const tick = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  vi.resetModules()
  calls.parse = 0
  calls.detect = 0
  // A browser with WebGL 2 (jsdom has none).
  vi.stubGlobal('WebGL2RenderingContext', class {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('parseModel and the KTX2 transcoder', () => {
  it('a model with KTX2 textures is not parsed before the KTX2 loader knows the GPU (configureKtx2); then it is', async () => {
    const { configureKtx2, parseModel } = await import('./loaders')
    let done = false
    const parsed = parseModel(glb(['KHR_texture_basisu'])).then(() => (done = true))
    await tick()
    // Parsed now, KTX2Loader.parse would throw "Missing initialization with .detectSupport()", and GLTFLoader would load the model untextured.
    expect(calls.parse).toBe(0)
    expect(done).toBe(false)
    configureKtx2({} as never)
    await parsed
    expect(calls.detect).toBe(1)
    expect(calls.parse).toBe(1)
  })

  it('a model without KTX2 textures is parsed at once, renderer or not', async () => {
    const { parseModel } = await import('./loaders')
    await parseModel(glb([]))
    await parseModel(glb(['KHR_draco_mesh_compression']))
    expect(calls.parse).toBe(2)
    expect(calls.detect).toBe(0)
  })

  it('once configured, a KTX2 model is parsed at once', async () => {
    const { configureKtx2, parseModel } = await import('./loaders')
    configureKtx2({} as never)
    await parseModel(glb(['KHR_texture_basisu']))
    expect(calls.parse).toBe(1)
  })

  it('a .gltf (JSON text) that uses KHR_texture_basisu waits as well', async () => {
    const { configureKtx2, parseModel } = await import('./loaders')
    const text = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, extensionsUsed: ['KHR_texture_basisu'] }))
    const parsed = parseModel(text.buffer)
    await tick()
    expect(calls.parse).toBe(0)
    configureKtx2({} as never)
    await parsed
    expect(calls.parse).toBe(1)
  })
})

describe('parseModel without a canvas: a KTX2 model does not wait for ever', () => {
  it('rejects after KTX2_WAIT_MS when no canvas has been made (the import shows its error)', async () => {
    vi.useFakeTimers()
    const { KTX2_WAIT_MS, parseModel } = await import('./loaders')
    let outcome: string | null = null
    const parsed = parseModel(glb(['KHR_texture_basisu'])).then(
      () => (outcome = 'parsed'),
      (e: Error) => (outcome = e.message),
    )
    await vi.advanceTimersByTimeAsync(KTX2_WAIT_MS - 1)
    expect(outcome).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await parsed
    expect(outcome).toMatch(/no canvas/i)
    expect(calls.parse).toBe(0)
  })

  it('a canvas made within the wait: parsed, and the timer is gone (nothing rejects later)', async () => {
    vi.useFakeTimers()
    const { KTX2_WAIT_MS, configureKtx2, parseModel } = await import('./loaders')
    const parsed = parseModel(glb(['KHR_texture_basisu']))
    await vi.advanceTimersByTimeAsync(KTX2_WAIT_MS / 2)
    configureKtx2({} as never)
    await parsed
    expect(calls.parse).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('the wait is ten seconds', async () => {
    const { KTX2_WAIT_MS } = await import('./loaders')
    expect(KTX2_WAIT_MS).toBe(10_000)
  })

  it('rejects at once when the browser has no WebGL 2 at all', async () => {
    vi.unstubAllGlobals()
    vi.useFakeTimers()
    const { parseModel } = await import('./loaders')
    await expect(parseModel(glb(['KHR_texture_basisu']))).rejects.toThrow(/WebGL 2/)
    expect(vi.getTimerCount()).toBe(0)
    expect(calls.parse).toBe(0)
  })

  it('a model without KTX2 textures still parses without a canvas, and without WebGL 2', async () => {
    vi.unstubAllGlobals()
    const { parseModel } = await import('./loaders')
    await parseModel(glb([]))
    expect(calls.parse).toBe(1)
  })
})
