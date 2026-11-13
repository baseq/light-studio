import * as THREE from 'three'
import { BENCHMARK } from '../core/view/quality'
import { runQualityBenchmark } from './qualityBenchmark'

/** Just enough of a renderer for the test's loop: a clock that each render advances, and records of what it was asked to do. */
function stubRenderer(msPerFrame: number) {
  let clock = 0
  let lostNow = false
  const listeners = new Set<() => void>()
  const renders: { target: THREE.WebGLRenderTarget | null; material: string; shadows: boolean }[] = []
  const reads: THREE.WebGLRenderTarget[] = []
  const created = new Set<{ dispose(): void }>()
  let target: THREE.WebGLRenderTarget | null = null
  const gl = {
    autoClear: true,
    shadowMap: { enabled: true, needsUpdate: true },
    extensions: { has: (name: string) => name === 'EXT_color_buffer_float' },
    getContext: () => ({ isContextLost: () => lostNow }),
    domElement: { addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) },
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => {
      target = t
    },
    render(scene: THREE.Scene) {
      const material = (scene.children[0] as THREE.Mesh).material as THREE.ShaderMaterial
      renders.push({ target, material: material.name, shadows: gl.shadowMap.enabled })
      if (material.name === 'quality-test-gather') clock += msPerFrame
    },
    readRenderTargetPixels(t: THREE.WebGLRenderTarget) {
      reads.push(t)
    },
  }
  return {
    gl: gl as unknown as THREE.WebGLRenderer,
    raw: gl,
    renders,
    reads,
    created,
    now: () => clock,
    loseContext() {
      lostNow = true
      for (const f of listeners) f()
    },
    listeners,
  }
}

const noYield = () => Promise.resolve()

it('draws the scene pass then the gather into targets of its own, reads one pixel of the result per frame, and counts frames after the warm-up', async () => {
  const r = stubRenderer(5)
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
  expect(run.samplesMs.length).toBe(BENCHMARK.maxFrames)
  expect(run.samplesMs.every((t) => t === 5)).toBe(true)
  expect(run.warmUpMs).toBe(5 * BENCHMARK.warmUpFrames)
  const frames = BENCHMARK.warmUpFrames + BENCHMARK.maxFrames
  expect(r.renders.length).toBe(2 * frames)
  expect(r.renders.slice(0, 2).map((x) => x.material)).toEqual(['quality-test-scene', 'quality-test-gather'])
  const [image, output] = [r.renders[0]!.target!, r.renders[1]!.target!]
  expect([image.width, image.height, output.width, output.height]).toEqual([BENCHMARK.width, BENCHMARK.height, BENCHMARK.width, BENCHMARK.height])
  expect(image.texture.type).toBe(THREE.HalfFloatType)
  expect(r.reads.length).toBe(frames)
  expect(r.reads.every((t) => t === output)).toBe(true)
})

it('stops within its measured-time budget; a slow device gives fewer samples', async () => {
  const r = stubRenderer(100)
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
  expect(run.samplesMs.length).toBe(Math.ceil(BENCHMARK.budgetMs / 100))
})

it('gives up after its cap, compilation included', async () => {
  const r = stubRenderer(BENCHMARK.capMs / 2 + 1)
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
  expect(run.samplesMs.length).toBe(0)
})

it('leaves the renderer as it found it: its target, clearing, and the shadow maps neither drawn nor their request consumed', async () => {
  const r = stubRenderer(5)
  const before = new THREE.WebGLRenderTarget(4, 4)
  r.raw.setRenderTarget(before)
  await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now })
  expect(r.renders.every((x) => !x.shadows)).toBe(true)
  expect(r.raw.shadowMap).toEqual({ enabled: true, needsUpdate: true })
  expect(r.raw.autoClear).toBe(true)
  expect(r.raw.getRenderTarget()).toBe(before)
  expect(r.listeners.size).toBe(0)
})

it('frees every target, geometry and material it made', async () => {
  const r = stubRenderer(5)
  const disposed: string[] = []
  const spy = (proto: { dispose(): void }, name: string) => vi.spyOn(proto, 'dispose').mockImplementation(function (this: unknown) {
    disposed.push(name)
  })
  spy(THREE.WebGLRenderTarget.prototype, 'target')
  spy(THREE.BufferGeometry.prototype, 'geometry')
  spy(THREE.ShaderMaterial.prototype, 'material')
  try {
    await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now })
  } finally {
    vi.restoreAllMocks()
  }
  expect(disposed.sort()).toEqual(['geometry', 'material', 'material', 'target', 'target'])
})

it('a frame the app drew between two of its own leaves the next sample out', async () => {
  const r = stubRenderer(5)
  let app = 0
  let yields = 0
  // The app draws a frame during every third pause.
  const yieldToPage = async () => {
    if (++yields % 3 === 0) app++
  }
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => app, yieldToPage, now: r.now }))!
  expect(run.discarded).toBeGreaterThan(0)
  expect(run.samplesMs.length + run.discarded).toBe(BENCHMARK.maxFrames)
})

it('abandons when the context is lost before or during the test, and still frees what it made', async () => {
  const r = stubRenderer(5)
  let yields = 0
  const disposed = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose')
  try {
    expect(await runQualityBenchmark(r.gl, { appFrames: () => 0, now: r.now, yieldToPage: async () => void (++yields === 5 && r.loseContext()) })).toBeNull()
    expect(disposed).toHaveBeenCalledTimes(2)
    expect(await runQualityBenchmark(r.gl, { appFrames: () => 0, now: r.now, yieldToPage: noYield })).toBeNull()
  } finally {
    vi.restoreAllMocks()
  }
})
