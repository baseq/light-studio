import * as THREE from 'three'
import { BENCHMARK } from '../core/view/quality'
import { runQualityBenchmark } from './qualityBenchmark'

/**
 * Just enough of a renderer for the test's loop: a clock that each gather advances by `msPerGather`, each scene pass by `scenePassMs` and each
 * read by `syncMs` (the fixed synchronisation the difference must cancel), and records of what it was asked to do.
 */
function stubRenderer(msPerGather: number, syncMs = 1.5, scenePassMs = 0.7) {
  let clock = 0
  let lostNow = false
  const listeners = new Set<() => void>()
  const renders: { target: THREE.WebGLRenderTarget | null; material: string; shadows: boolean; source: THREE.Texture | null }[] = []
  const reads: THREE.WebGLRenderTarget[] = []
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
      renders.push({ target, material: material.name, shadows: gl.shadowMap.enabled, source: (material.uniforms.image?.value as THREE.Texture | undefined) ?? null })
      clock += material.name === 'quality-test-gather' ? msPerGather : scenePassMs
    },
    readRenderTargetPixels(t: THREE.WebGLRenderTarget) {
      reads.push(t)
      clock += syncMs
    },
  }
  return {
    gl: gl as unknown as THREE.WebGLRenderer,
    raw: gl,
    renders,
    reads,
    now: () => clock,
    loseContext() {
      lostNow = true
      for (const f of listeners) f()
    },
    listeners,
  }
}

const noYield = () => Promise.resolve()

it('each measured frame times one gather and the heavy load, each with its own read; the per-gather time is their difference, the fixed synchronisation cancelled', async () => {
  for (const sync of [0.3, 4]) {
    const r = stubRenderer(0.5, sync)
    const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
    // Within the measured-time budget (each frame here takes about 20 to 26 ms).
    expect(run.samplesMs.length).toBeGreaterThanOrEqual(BENCHMARK.minSamples)
    expect(run.samplesMs.length).toBeLessThanOrEqual(BENCHMARK.maxFrames)
    for (const s of run.samplesMs) expect(s).toBeCloseTo(0.5, 9)
    // 4 gathers differ by 1.5 ms, 8 by 3.5, 16 by 7.5, 32 by 15.5: the first at least minDifferenceMs (8) is 32.
    expect(run.gathers).toBe(32)
    for (let i = 0; i < run.lightMs.length; i++) {
      expect(run.lightMs[i]).toBeCloseTo(0.7 + 0.5 + sync, 9)
      expect(run.heavyMs[i]).toBeCloseTo(0.7 + 32 * 0.5 + sync, 9)
    }
  }
})

it('the heavy load grows until the difference is several milliseconds (at most maxGathers): a fast device is not read in 1 ms timer steps', async () => {
  const slow = stubRenderer(5)
  expect((await runQualityBenchmark(slow.gl, { appFrames: () => 0, yieldToPage: noYield, now: slow.now }))!.gathers).toBe(BENCHMARK.startGathers)
  const fast = stubRenderer(0.01)
  expect((await runQualityBenchmark(fast.gl, { appFrames: () => 0, yieldToPage: noYield, now: fast.now }))!.gathers).toBe(BENCHMARK.maxGathers)
})

it('the gathers of a load are chained: each reads the one before it (no driver can skip one as overwritten); the read is of the last', async () => {
  const r = stubRenderer(0.5)
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
  const loads: (typeof r.renders)[] = []
  for (const x of r.renders) {
    if (x.material === 'quality-test-scene') loads.push([])
    else loads[loads.length - 1]!.push(x)
  }
  const heavy = loads.find((l) => l.length === run.gathers)!
  const image = r.renders[0]!.target!
  expect(heavy[0]!.source).toBe(image.texture)
  for (let g = 1; g < heavy.length; g++) {
    expect(heavy[g]!.source).toBe(heavy[g - 1]!.target!.texture)
    expect(heavy[g]!.target).not.toBe(heavy[g - 1]!.target)
  }
  expect(r.reads.length).toBe(loads.length)
  expect([image.width, image.height]).toEqual([BENCHMARK.width, BENCHMARK.height])
  expect(image.texture.type).toBe(THREE.HalfFloatType)
})

it('stops within its measured-time budget once it has the minimum of samples; a slow device still gets the minimum within the cap', async () => {
  const r = stubRenderer(20)
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
  expect(run.samplesMs.length).toBeGreaterThanOrEqual(BENCHMARK.minSamples)
  expect(run.samplesMs.length).toBeLessThan(BENCHMARK.maxFrames)
})

it('gives up after its cap, compilation included', async () => {
  const r = stubRenderer(BENCHMARK.capMs / 4)
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => 0, yieldToPage: noYield, now: r.now }))!
  expect(run.samplesMs.length).toBe(0)
})

it('leaves the renderer as it found it: its target, clearing, and the shadow maps neither drawn nor their request consumed', async () => {
  const r = stubRenderer(0.5)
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
  const r = stubRenderer(0.5)
  const disposed: string[] = []
  const spy = (proto: { dispose(): void }, name: string) =>
    vi.spyOn(proto, 'dispose').mockImplementation(function (this: unknown) {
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
  expect(disposed.sort()).toEqual(['geometry', 'material', 'material', 'target', 'target', 'target'])
})

it('a frame the app drew between two of its own leaves the next sample out', async () => {
  const r = stubRenderer(0.5)
  let app = 0
  let yields = 0
  // The app draws a frame during every third pause.
  const yieldToPage = async () => {
    if (++yields % 3 === 0) app++
  }
  const run = (await runQualityBenchmark(r.gl, { appFrames: () => app, yieldToPage, now: r.now }))!
  expect(run.discarded).toBeGreaterThan(0)
  expect(run.samplesMs.length).toBeGreaterThan(0)
  expect(run.samplesMs.length + run.discarded).toBeLessThanOrEqual(BENCHMARK.maxFrames)
})

it('abandons when the context is lost before or during the test, and still frees what it made', async () => {
  const r = stubRenderer(0.5)
  let yields = 0
  const disposed = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose')
  try {
    expect(await runQualityBenchmark(r.gl, { appFrames: () => 0, now: r.now, yieldToPage: async () => void (++yields === 5 && r.loseContext()) })).toBeNull()
    expect(disposed).toHaveBeenCalledTimes(3)
    expect(await runQualityBenchmark(r.gl, { appFrames: () => 0, now: r.now, yieldToPage: noYield })).toBeNull()
  } finally {
    vi.restoreAllMocks()
  }
})
