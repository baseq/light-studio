;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect } from 'react'
import * as THREE from 'three'
import { cameraEv100, cameraExposureScale } from '../../core/optics/exposure'
import { addNode } from '../../core/scene/edit'
import { createCamera, createEmptyScene } from '../../core/schema/factory'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { registerObject } from '../objectRegistry'
import { liveViews } from './viewState'
import { ViewLayout } from './ViewLayout'
import { viewStats } from './viewStats'

const S = () => useDocumentStore.getState()

let gl: THREE.WebGLRenderer | null = null
function Capture() {
  const state = useThree()
  useEffect(() => {
    gl = state.gl
  }, [state])
  return null
}

/** A camera node with an object in the scene where the registry finds it (as SceneNodes would register it). */
function CameraNodeObject({ id }: { id: string }) {
  return <group ref={(g) => (g ? registerObject(id, g) : undefined)} position={[0, 1.5, 4]} />
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().load(createEmptyScene('t', 0))
  S().apply((d) => {
    const c = { ...createCamera('C'), id: 'C' }
    addNode(d, c)
    d.activeCameraId = 'C'
  })
})

/**
 * The test renderer's WebGL context is a stub that cannot make framebuffers: render targets are recorded instead of bound (the renderer draws
 * to the stub's default framebuffer, which is all these tests need).
 */
function stubRenderTargets(renderer: THREE.WebGLRenderer) {
  // Depth of field copies the image's depth between the targets' framebuffers: give every target a stand-in one.
  const get = renderer.properties.get.bind(renderer.properties)
  renderer.properties.get = (o: unknown) => {
    const p = get(o) as { __webglFramebuffer?: object }
    if ((o as THREE.WebGLRenderTarget).isWebGLRenderTarget && !p.__webglFramebuffer) p.__webglFramebuffer = {}
    return p
  }
  let current: THREE.WebGLRenderTarget | null = null
  renderer.setRenderTarget = (t) => {
    current = t as THREE.WebGLRenderTarget | null
  }
  renderer.getRenderTarget = () => current
}

async function mount() {
  const r = await ReactThreeTestRenderer.create(
    <>
      <ViewLayout />
      <CameraNodeObject id="C" />
      <Capture />
    </>,
    { width: 800, height: 600, onCreated: (state) => stubRenderTargets(state.gl) },
  )
  return r
}

it('in split, draws the camera view then the editor view, each in its own rectangle, and puts the renderer back as it found it', async () => {
  // Depth of field off: the camera view is the scene render and its presentation, nothing else (depth of field is tested below).
  useEditorStore.setState({ viewLayout: 'split', depthOfField: false })
  const r = await mount()
  const renderer = gl!
  const renders: { target: THREE.RenderTarget | null; camera: THREE.Camera; toneMapping: THREE.ToneMapping; exposure: number; viewport: number[]; scissor: number[]; clearColour: number; clearAlpha: number }[] = []
  const realRender = renderer.render.bind(renderer)
  renderer.render = (s, c) => {
    const v = new THREE.Vector4()
    const sc = new THREE.Vector4()
    renderer.getViewport(v)
    renderer.getScissor(sc)
    renders.push({ target: renderer.getRenderTarget(), camera: c, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, viewport: v.toArray(), scissor: sc.toArray(), clearColour: renderer.getClearColor(new THREE.Color()).getHex(), clearAlpha: renderer.getClearAlpha() })
    realRender(s, c)
  }
  renderer.toneMappingExposure = 0.0123 // the viewer's exposure, as the Exposure component sets it
  const exposure = renderer.toneMappingExposure
  const autoClear = renderer.autoClear
  renderer.setClearColor(0x123456, 0.25)
  const viewportBefore = renderer.getViewport(new THREE.Vector4()).toArray()
  const scissorBefore = renderer.getScissor(new THREE.Vector4()).toArray()
  await r.advanceFrames(1, 16)
  const views = liveViews()!
  expect(views.arrangement).toBe('stacked')
  // Camera view: the scene into the offscreen image (no tone mapping), then the image presented into the gate; then the editor view.
  const [image, present, editor] = renders
  expect(renders).toHaveLength(3)
  expect(image!.target).not.toBeNull()
  expect(image!.toneMapping).toBe(THREE.NoToneMapping)
  expect(image!.target!.width).toBe(views.device.gate!.width)
  expect(image!.target!.height).toBe(views.device.gate!.height)
  expect((image!.target!.texture as THREE.Texture).type).toBe(THREE.HalfFloatType)
  expect(present!.target).toBeNull()
  const ratio = renderer.getPixelRatio()
  const gate = views.device.gate!
  const bufferHeight = renderer.domElement.height
  // three.js counts viewports in CSS pixels from the bottom.
  expect(present!.viewport).toEqual([gate.x / ratio, (bufferHeight - gate.y - gate.height) / ratio, gate.width / ratio, gate.height / ratio])
  expect(present!.toneMapping).toBe(THREE.ACESFilmicToneMapping)
  expect(image!.exposure).toBe(1)
  // The camera's exposure for its own view (ISO 800, f/2.8, 1/48 s by default), and the viewer's for the editor view drawn after it.
  expect(present!.exposure).toBeCloseTo(cameraExposureScale(cameraEv100(2.8, 1 / 48, 800, 0)), 12)
  expect(editor!.exposure).toBe(0.0123)
  // The editor view is drawn with the renderer's own clear colour and tone mapping, not the camera view's (black, alpha 0; none).
  expect(editor!.clearColour).toBe(0x123456)
  expect(editor!.clearAlpha).toBe(0.25)
  expect(editor!.toneMapping).toBe(THREE.ACESFilmicToneMapping)
  const e = views.device.editor!
  expect(editor!.target).toBeNull()
  expect(editor!.viewport).toEqual([0, 0, e.width / ratio, e.height / ratio])
  expect(editor!.scissor).toEqual(editor!.viewport)
  expect(((editor!.camera as THREE.PerspectiveCamera).aspect)).toBeCloseTo(e.width / e.height, 9)
  // Put back.
  expect(renderer.toneMappingExposure).toBe(exposure)
  expect(renderer.autoClear).toBe(autoClear)
  expect(renderer.getScissorTest()).toBe(false)
  expect(renderer.getClearColor(new THREE.Color()).getHex()).toBe(0x123456)
  expect(renderer.getClearAlpha()).toBe(0.25)
  expect(renderer.getViewport(new THREE.Vector4()).toArray()).toEqual(viewportBefore)
  expect(renderer.getScissor(new THREE.Vector4()).toArray()).toEqual(scissorBefore)
  expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping)
  expect(viewStats.sceneRendersLastFrame).toBe(2)
  expect(viewStats.dofRan).toBe(false)
  expect(viewStats.dofSkipReason).toBe('off')
  expect(viewStats.dofTargets).toBe(0)
  // The camera view is rendered by the active camera's lens: 35 mm on full frame by default.
  expect((image!.camera as THREE.PerspectiveCamera).aspect).toBeCloseTo(1.5, 9)
  expect((image!.camera as THREE.PerspectiveCamera).getWorldPosition(new THREE.Vector3()).toArray()).toEqual([0, 1.5, 4])
  await r.unmount()
})

it('reallocates the image only when the gate changes size, and frees it then and on unmount', async () => {
  // Depth of field off: only the image is counted here (the depth of field's targets are tested below).
  useEditorStore.setState({ viewLayout: 'camera', depthOfField: false })
  const r = await mount()
  const targets = new Set<THREE.RenderTarget>()
  const realRender = gl!.render.bind(gl!)
  gl!.render = (s, c) => {
    const t = gl!.getRenderTarget()
    if (t) targets.add(t)
    realRender(s, c)
  }
  await r.advanceFrames(5, 16)
  expect(targets.size).toBe(1)
  const [first] = [...targets]
  const disposed = vi.spyOn(first!, 'dispose')
  const height = viewStats.cameraImageHeight
  await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { sensorWidth: 24.89, sensorHeight: 18.66, sensorPreset: 'super-35' })))
  await r.advanceFrames(2, 16)
  expect(viewStats.cameraImageHeight).toBeGreaterThan(height) // a squarer gate in the same rectangle
  expect(targets.size).toBe(2)
  expect(disposed).toHaveBeenCalledTimes(1)
  const second = [...targets][1]!
  const disposedLast = vi.spyOn(second, 'dispose')
  await r.unmount()
  expect(disposedLast).toHaveBeenCalledTimes(1)
  expect(liveViews()).toBeNull()
})

it('the editor layout renders the editor view alone, over the whole canvas', async () => {
  const r = await mount()
  const calls: (THREE.RenderTarget | null)[] = []
  const realRender = gl!.render.bind(gl!)
  gl!.render = (s, c) => {
    calls.push(gl!.getRenderTarget())
    realRender(s, c)
  }
  await r.advanceFrames(1, 16)
  expect(calls).toEqual([null])
  expect(liveViews()!.device.camera).toBeNull()
  expect(liveViews()!.device.editor).toEqual({ x: 0, y: 0, width: gl!.domElement.width, height: gl!.domElement.height })
  await r.unmount()
})

/** Records every render: its target, and the renderer's state at that moment. */
function recordRenders(renderer: THREE.WebGLRenderer) {
  const renders: { target: THREE.RenderTarget | null; material: string; toneMapping: THREE.ToneMapping; exposure: number; clearColour: number; clearAlpha: number; viewport: number[] }[] = []
  const realRender = renderer.render.bind(renderer)
  renderer.render = (s, c) => {
    const mesh = s.children[0] as THREE.Mesh | undefined
    const material = (mesh?.material as THREE.Material | undefined)?.name ?? ''
    renders.push({ target: renderer.getRenderTarget(), material, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, clearColour: renderer.getClearColor(new THREE.Color()).getHex(), clearAlpha: renderer.getClearAlpha(), viewport: renderer.getViewport(new THREE.Vector4()).toArray() })
    realRender(s, c)
  }
  return renders
}

describe('depth of field', () => {
  it('runs between the scene render and the presentation, which then shows its result; the editor view is drawn as without it', async () => {
    useEditorStore.setState({ viewLayout: 'split' })
    expect(useEditorStore.getState().depthOfField).toBe(true) // on by default
    // 135 mm at f/1.4 focused at 2 m: strongly blurred, so every pass runs (the prefilter only runs for large blur circles).
    S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 135, fNumber: 1.4, focusDistance: 2 }))
    const r = await mount()
    const renderer = gl!
    const renders = recordRenders(renderer)
    renderer.toneMappingExposure = 0.0123
    renderer.setClearColor(0x123456, 0.25)
    await r.advanceFrames(1, 16)
    const names = renders.map((x) => x.material)
    // The scene into the image, the passes (each into its own target), the presentation, the editor view.
    const prefilter = ['dof-prefilter-colour', 'dof-prefilter-coc']
    expect(names).toEqual(['', 'dof-tiles', 'dof-dilate', 'dof-gate', 'dof-keep', 'dof-coc', ...prefilter, ...prefilter, ...prefilter, ...prefilter, 'dof-near-64', 'dof-far-64', 'dof-composite', 'camera-view-present', ''])
    const passes = renders.slice(1, 17)
    for (const p of passes) {
      expect(p.target).not.toBeNull()
      expect(p.target).not.toBe(renders[0]!.target)
    }
    expect(viewStats.dofRan).toBe(true)
    expect(viewStats.dofPassesLastFrame).toBe(17) // the depth copy and sixteen draws
    expect(viewStats.dofTargets).toBe(18)
    expect(viewStats.sceneRendersLastFrame).toBe(2)
    // The composite's target is what the present pass shows.
    const out = renders[16]!.target as THREE.WebGLRenderTarget
    expect(out.width).toBe(liveViews()!.device.gate!.width)
    expect(out.texture.type).toBe(THREE.HalfFloatType)
    // The editor view: same state as with depth of field off.
    const editor = renders[18]!
    expect(editor.target).toBeNull()
    expect(editor.exposure).toBe(0.0123)
    expect(editor.toneMapping).toBe(THREE.ACESFilmicToneMapping)
    expect(editor.clearColour).toBe(0x123456)
    expect(editor.clearAlpha).toBe(0.25)
    const e = liveViews()!.device.editor!
    const ratio = renderer.getPixelRatio()
    expect(editor.viewport).toEqual([0, 0, e.width / ratio, e.height / ratio])
    expect(renderer.getRenderTarget()).toBeNull()
    await r.unmount()
  })

  it('skips the prefilter when no blur circle in view is large enough for any gather to read it', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mount()
    const names = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    expect(names.map((x) => x.material)).toEqual(['', 'dof-tiles', 'dof-dilate', 'dof-gate', 'dof-keep', 'dof-coc', 'dof-near-64', 'dof-far-64', 'dof-composite', 'camera-view-present'])
    await r.unmount()
  })

  it('compares each run with the last: the depth alternates between two targets, the tile pass reads both, the later passes are gated', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mount()
    const seen: { name: string; uniforms: Record<string, THREE.IUniform> }[] = []
    const realRender = gl!.render.bind(gl!)
    gl!.render = (sc, c) => {
      const m = (sc.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined
      seen.push({ name: m?.name ?? '', uniforms: { ...(m?.uniforms ?? {}) } })
      realRender(sc, c)
    }
    const tileInputs = () => {
      const u = seen.find((x) => x.name === 'dof-tiles')!.uniforms
      return { now: u.depthNow!.value as THREE.Texture, before: u.depthBefore!.value as THREE.Texture }
    }
    await r.advanceFrames(1, 16)
    const first = tileInputs()
    expect(first.now).not.toBe(first.before)
    // Every pass after the change test is gated by its one-texel result.
    const gateIndex = seen.findIndex((x) => x.name === 'dof-gate')
    expect(gateIndex).toBeGreaterThan(seen.findIndex((x) => x.name === 'dof-tiles'))
    const gated = seen.slice(gateIndex + 1).filter((x) => x.name.startsWith('dof-'))
    expect(gated.map((x) => x.name)).toEqual(['dof-keep', 'dof-coc', 'dof-near-64', 'dof-far-64', 'dof-composite'])
    for (const x of gated) expect(x.uniforms.gate?.value, x.name).toBeTruthy()
    seen.length = 0
    await r.advanceFrames(1, 16)
    const second = tileInputs()
    expect(second.now).toBe(first.before)
    expect(second.before).toBe(first.now)
    await r.unmount()
  })

  it('half resolution on Medium and Low: 32 and 16 samples, the gathers into half-size targets', async () => {
    useEditorStore.setState({ viewLayout: 'camera', qualityTier: 'medium' })
    const r = await mount()
    const renders = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    const near = renders.find((x) => x.material === 'dof-near-32')!
    const out = renders.find((x) => x.material === 'dof-composite')!
    expect(near.target!.width).toBe(Math.ceil(out.target!.width / 2))
    expect(near.target!.height).toBe(Math.ceil(out.target!.height / 2))
    renders.length = 0
    await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ qualityTier: 'low' }))
    await r.advanceFrames(1, 16)
    expect(renders.some((x) => x.material === 'dof-far-16')).toBe(true)
    await r.unmount()
  })

  it('skipped when no blur circle in view can reach a pixel: the render is exactly the path without depth of field, nothing allocated', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    // 8 mm at f/32 focused at 3 m: at infinity (nothing else is in view) the blur circle is 0.0007 mm, far under a pixel.
    S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 8, fNumber: 32 }))
    const r = await mount()
    const renders = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    expect(renders.map((x) => x.material)).toEqual(['', 'camera-view-present'])
    expect(viewStats.dofRan).toBe(false)
    expect(viewStats.dofSkipReason).toBe('under-a-pixel')
    expect(viewStats.dofLargestPx).toBeLessThan(1)
    expect(viewStats.dofPassesLastFrame).toBe(0)
    expect(viewStats.dofTargets).toBe(0)
    await r.unmount()
  })

  it('toggled 20 times: its targets are made once and kept (no churn), and freed on unmount', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mount()
    const targets = new Set<THREE.RenderTarget>()
    const realRender = gl!.render.bind(gl!)
    gl!.render = (s, c) => {
      const t = gl!.getRenderTarget()
      if (t) targets.add(t)
      realRender(s, c)
    }
    // 135 mm f/1.4 at 2 m: every pass runs.
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 135, fNumber: 1.4, focusDistance: 2 })))
    await r.advanceFrames(2, 16)
    const first = targets.size
    // The image and the pass targets drawn into (the two depth targets are written by a copy, not a render).
    expect(first).toBe(17)
    const disposed = [...targets].map((t) => vi.spyOn(t, 'dispose'))
    for (let i = 0; i < 20; i++) {
      await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setDepthOfField(i % 2 === 1))
      await r.advanceFrames(1, 16)
      expect(viewStats.dofRan).toBe(i % 2 === 1)
    }
    expect(targets.size).toBe(first)
    for (const d of disposed) expect(d).not.toHaveBeenCalled()
    await r.unmount()
    for (const d of disposed) expect(d).toHaveBeenCalledTimes(1)
  })

  it('its targets follow the gate: remade when its size changes, at the new size', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mount()
    const renders = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    const before = renders.find((x) => x.material === 'dof-composite')!.target!
    const disposed = vi.spyOn(before, 'dispose')
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { sensorWidth: 24.89, sensorHeight: 18.66, sensorPreset: 'super-35' })))
    renders.length = 0
    await r.advanceFrames(1, 16)
    const after = renders.find((x) => x.material === 'dof-composite')!.target!
    expect(after).not.toBe(before)
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(after.width).toBe(liveViews()!.device.gate!.width)
    expect(after.height).toBe(liveViews()!.device.gate!.height)
    await r.unmount()
  })

  it('"Blur limited" is set in the store when a blur circle in view is larger than drawn, and cleared when not', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    // 135 mm f/1.4 focused at 2 m: at infinity 6.98 mm, 19% of the sensor width, over the maximum (8%).
    S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 135, fNumber: 1.4, focusDistance: 2 }))
    const r = await mount()
    await r.advanceFrames(1, 16)
    expect(viewStats.blurLimited).toBe(true)
    expect(useEditorStore.getState().blurLimited).toBe(true)
    expect(viewStats.dofLargestPx).toBeGreaterThan(viewStats.dofMaxDiameterPx)
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { fNumber: 16 })))
    await r.advanceFrames(1, 16)
    expect(viewStats.blurLimited).toBe(false)
    expect(useEditorStore.getState().blurLimited).toBe(false)
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { fNumber: 1.4 })))
    await r.advanceFrames(1, 16)
    expect(useEditorStore.getState().blurLimited).toBe(true)
    // Off: not limited.
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setDepthOfField(false))
    await r.advanceFrames(1, 16)
    expect(useEditorStore.getState().blurLimited).toBe(false)
    await r.unmount()
  })
})
