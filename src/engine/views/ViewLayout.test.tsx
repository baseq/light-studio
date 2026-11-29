;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { cameraEv100, cameraExposureScale, shutterSeconds } from '../../core/optics/exposure'
import { addNode, removeNode, updateNode } from '../../core/scene/edit'
import { createCamera, createEmptyScene } from '../../core/schema/factory'
import type { CameraNode, PlacedNode } from '../../core/schema/types'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { FrameRequester } from '../FrameRequester'
import { ShadowFitter } from '../ShadowFitter'
import { markCameraViewDirty, requestEditorFrame, requestFrame } from '../frames'
import { setLegendRoom } from './legendRoom'
import { registerObject } from '../objectRegistry'
import { liveViews } from './viewState'
import { DOF_RELEASE_DELAY_MS, ViewLayout } from './ViewLayout'
import { cameraImage, cameraSlotStats, viewStats } from './viewStats'
import { cameraBudgets } from '../../core/view/quality'
import { deviceClass } from '../deviceClass'

/** A CSS-pixel viewport as three.js turns it into device pixels: the same by floor (setRenderTarget) and by round (setViewport), or NaN. */
const asDevice = (v: number[], ratio: number): number[] => v.map((x) => (Math.floor(x * ratio) === Math.round(x * ratio) ? Math.floor(x * ratio) : Number.NaN))

const S = () => useDocumentStore.getState()

let gl: THREE.WebGLRenderer | null = null
/** How many follow-up frames the views asked for (react-three-fiber's invalidate). */
let invalidations = 0
/** The canvas's store, for calling its invalidate as components do. */
let storeGet: (() => { invalidate: (frames?: number) => void }) | null = null
const canvasListeners = new Map<string, Set<(e: Event) => void>>()
/** Calls the canvas's listeners of an event type. */
/** Lets the deferred follow-up frame request (after the next paint) happen. */
const afterPaint = () => new Promise<void>((r) => setTimeout(r, 40))
const fireCanvas = (type: string) => canvasListeners.get(type)?.forEach((f) => f(new Event(type, { cancelable: true })))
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

async function mount(withRequester = false, extra: ReactNode = null, size = { width: 800, height: 600 }) {
  const r = await ReactThreeTestRenderer.create(
    <>
      <ViewLayout />
      <CameraNodeObject id="C" />
      <Capture />
      {withRequester && <FrameRequester />}
      {extra}
    </>,
    {
      width: size.width,
      height: size.height,
      onCreated: (state) => {
        stubRenderTargets(state.gl)
        // Counted, and passed on to whatever invalidate is there (FrameRequester's, when it is mounted and got here first).
        const inner = state.get().invalidate
        state.set({
          invalidate: (frames?: number) => {
            invalidations++
            inner(frames)
          },
        })
        storeGet = state.get
      },
      // The test canvas has no events: listeners are kept here and called by fireCanvas.
      beforeReturn: (canvas: HTMLCanvasElement) => {
        canvasListeners.clear()
        const c = canvas as unknown as { addEventListener: unknown; removeEventListener: unknown }
        c.addEventListener = (type: string, f: (e: Event) => void) => void (canvasListeners.get(type) ?? canvasListeners.set(type, new Set()).get(type)!).add(f)
        c.removeEventListener = (type: string, f: (e: Event) => void) => void canvasListeners.get(type)?.delete(f)
      },
    },
  )
  return r
}

it('in split, draws the camera view then the editor view, each in its own rectangle, and puts the renderer back as it found it', async () => {
  // Depth of field off: the camera view is the scene render and its presentation, nothing else (depth of field is tested below).
  useEditorStore.setState({ viewLayout: 'split', depthOfField: false })
  const r = await mount()
  const renderer = gl!
  const renders: { target: THREE.RenderTarget | null; camera: THREE.Camera; toneMapping: THREE.ToneMapping; exposure: number; passExposure: unknown; viewport: number[]; scissor: number[]; clearColour: number; clearAlpha: number }[] = []
  const realRender = renderer.render.bind(renderer)
  renderer.render = (s, c) => {
    const v = new THREE.Vector4()
    const sc = new THREE.Vector4()
    renderer.getViewport(v)
    renderer.getScissor(sc)
    // The display pass's own exposure uniform (the camera's), when the render is the display pass.
    const passExposure = ((s.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined)?.uniforms?.exposure?.value
    renders.push({ target: renderer.getRenderTarget(), camera: c, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, passExposure, viewport: v.toArray(), scissor: sc.toArray(), clearColour: renderer.getClearColor(new THREE.Color()).getHex(), clearAlpha: renderer.getClearAlpha() })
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
  // three.js counts viewports in CSS pixels from the bottom; they come back as exactly the device rectangle (by floor and by round).
  expect(asDevice(present!.viewport, ratio)).toEqual([gate.x, bufferHeight - gate.y - gate.height, gate.width, gate.height])
  expect(image!.exposure).toBe(1)
  // The camera's exposure for its own view (ISO 800, f/2.8, 1/48 s by default) is the display pass's own uniform (the pass does its own
  // tone mapping); the viewer's is the renderer's, for the editor view drawn after it.
  expect(present!.passExposure).toBeCloseTo(cameraExposureScale(cameraEv100(2.8, 1 / 48, 800, 0)), 12)
  expect(editor!.exposure).toBe(0.0123)
  // The editor view is drawn with the renderer's own clear colour and tone mapping, not the camera view's (black, alpha 0; none).
  expect(editor!.clearColour).toBe(0x123456)
  expect(editor!.clearAlpha).toBe(0.25)
  expect(editor!.toneMapping).toBe(THREE.ACESFilmicToneMapping)
  const e = views.device.editor!
  expect(editor!.target).toBeNull()
  expect(asDevice(editor!.viewport, ratio)).toEqual([0, 0, e.width, e.height])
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
  const blurred = () => S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 135, fNumber: 1.4, focusDistance: 2 }))
  const prefilter = ['dof-prefilter-colour', 'dof-prefilter-share']
  const changeTest = ['dof-hash', 'dof-rows', 'dof-gate']
  /** Mounted, past depth of field's first frame (which presents the plain image and leaves its passes to the next). */
  const mountStarted = async () => {
    const r = await mount()
    await r.advanceFrames(1, 16)
    return r
  }

  it('its first frame presents the plain image and asks for exactly one more frame, which runs it', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    blurred()
    const r = await mount()
    const renders = recordRenders(gl!)
    invalidations = 0
    await r.advanceFrames(1, 16)
    expect(renders.map((x) => x.material).filter((m) => m.startsWith('dof-'))).toEqual([])
    expect(viewStats.dofRan).toBe(false)
    await afterPaint()
    expect(invalidations).toBe(1)
    renders.length = 0
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    expect(renders.map((x) => x.material)).toContain('dof-far-64')
    // Nothing more is asked for: an unchanged scene then renders no frames.
    await afterPaint()
    expect(invalidations).toBe(1)
    await r.unmount()
  })

  describe('pending: needed but not yet presented', () => {
    const pending = () => useEditorStore.getState().dofPending

    it('needed, then pending through the first frame, then presented', async () => {
      useEditorStore.setState({ viewLayout: 'camera', dofPending: false })
      blurred()
      const r = await mount()
      expect(pending()).toBe(false)
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      await r.advanceFrames(1, 16)
      expect(viewStats.dofRan).toBe(true)
      expect(pending()).toBe(false)
      await r.unmount()
    })

    it('toggled off while pending: not pending', async () => {
      useEditorStore.setState({ viewLayout: 'camera', dofPending: false })
      blurred()
      const r = await mount()
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setDepthOfField(false))
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(false)
      await r.unmount()
    })

    it('the gate changes size while pending (its targets are made anew): presented with the next frame', async () => {
      useEditorStore.setState({ viewLayout: 'camera', dofPending: false })
      blurred()
      const r = await mount()
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { sensorWidth: 24.89, sensorHeight: 18.66, sensorPreset: 'super-35' })))
      await r.advanceFrames(1, 16)
      expect(viewStats.dofRan).toBe(true)
      expect(pending()).toBe(false)
      await r.unmount()
    })

    it('the context is lost and restored while pending: still pending until a blurred frame is presented after it', async () => {
      useEditorStore.setState({ viewLayout: 'camera', dofPending: false })
      blurred()
      const r = await mount()
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      fireCanvas('webglcontextlost')
      expect(pending()).toBe(true)
      expect(canvasListeners.get('webglcontextrestored')?.size).toBeGreaterThan(0)
      fireCanvas('webglcontextrestored')
      await afterPaint()
      invalidations = 0
      // The first frame after the restore compiles everything again: the plain image, still pending, and one more frame asked for.
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      await afterPaint()
      expect(invalidations).toBe(1)
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(false)
      await r.unmount()
    })

    it('the layout goes to the editor view alone while pending: not pending (the camera view is released)', async () => {
      useEditorStore.setState({ viewLayout: 'camera', dofPending: false })
      blurred()
      const r = await mount()
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ viewLayout: 'editor' }))
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(false)
      // The deferred follow-up frame then finds nothing to do: still not pending.
      await afterPaint()
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(false)
      // Back to the camera view: its first depth-of-field frame (programs never compiled) is deferred again, as at the start.
      await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ viewLayout: 'camera' }))
      await r.advanceFrames(1, 16)
      expect(viewStats.dofSkipReason).toBe('first-frame')
      expect(pending()).toBe(true)
      await afterPaint()
      await r.advanceFrames(1, 16)
      expect(viewStats.dofRan).toBe(true)
      expect(pending()).toBe(false)
      await r.unmount()
    })

    it('the view’s camera is deleted while pending: not pending', async () => {
      useEditorStore.setState({ viewLayout: 'split', dofPending: false })
      blurred()
      const r = await mount()
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(true)
      // The only camera, the one the view shows, leaves the scene: the view has no camera.
      await ReactThreeTestRenderer.act(async () => S().apply((d) => removeNode(d, 'C')))
      await r.advanceFrames(1, 16)
      expect(pending()).toBe(false)
      await r.unmount()
    })

    it('skipped (no blur circle reaches a pixel): not pending', async () => {
      useEditorStore.setState({ viewLayout: 'camera', dofPending: true })
      S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 8, fNumber: 22, focusDistance: 1 }))
      const r = await mount()
      await r.advanceFrames(1, 16)
      expect(viewStats.dofRan).toBe(false)
      expect(pending()).toBe(false)
      await r.unmount()
    })
  })

  it('runs between the scene render and the presentation, which composites its layers; the editor view is drawn as without it', async () => {
    useEditorStore.setState({ viewLayout: 'split' })
    expect(useEditorStore.getState().depthOfField).toBe(true) // on by default
    // 135 mm at f/1.4 focused at 2 m: strongly blurred, so every pass runs (the prefilter only runs for large blur circles).
    blurred()
    const r = await mountStarted()
    const renderer = gl!
    const renders = recordRenders(renderer)
    renderer.toneMappingExposure = 0.0123
    renderer.setClearColor(0x123456, 0.25)
    await r.advanceFrames(1, 16)
    const names = renders.map((x) => x.material)
    expect(names).toEqual([
      '',
      ...changeTest,
      'dof-prep-colour',
      'dof-prep-coc',
      'dof-tiles',
      'dof-dilate',
      ...prefilter,
      ...prefilter,
      ...prefilter,
      ...prefilter,
      ...prefilter,
      ...prefilter,
      'dof-near-64',
      'dof-far-64',
      // (No mask pass: the working image is the image's size, so the present pass takes the blend from the blur circles.)
      'camera-view-present-dof',
      '',
    ])
    for (const p of renders.slice(1, 22)) {
      expect(p.target).not.toBeNull()
      expect(p.target).not.toBe(renders[0]!.target)
    }
    expect(viewStats.dofRan).toBe(true)
    expect(viewStats.dofPassesLastFrame).toBe(21)
    expect(viewStats.sceneRendersLastFrame).toBe(2)
    // The image target has a depth texture (the resolve writes it; depth of field reads it), and the working image is the image's size.
    const image = renders[0]!.target as THREE.WebGLRenderTarget
    expect(image.depthTexture).toBeTruthy()
    const working = renders[4]!.target as THREE.WebGLRenderTarget
    expect([working.width, working.height]).toEqual([image.width, image.height])
    // The editor view: same state as with depth of field off.
    const editor = renders[23]!
    expect(editor.target).toBeNull()
    expect(editor.exposure).toBe(0.0123)
    expect(editor.toneMapping).toBe(THREE.ACESFilmicToneMapping)
    expect(editor.clearColour).toBe(0x123456)
    expect(editor.clearAlpha).toBe(0.25)
    const e = liveViews()!.device.editor!
    const ratio = renderer.getPixelRatio()
    expect(asDevice(editor.viewport, ratio)).toEqual([0, 0, e.width, e.height])
    expect(renderer.getRenderTarget()).toBeNull()
    await r.unmount()
  })

  it('skips the prefilter when no blur circle in view is large enough for any gather to read it', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mountStarted()
    const names = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    expect(names.map((x) => x.material)).toEqual(['', ...changeTest, 'dof-prep-colour', 'dof-prep-coc', 'dof-tiles', 'dof-dilate', 'dof-near-64', 'dof-far-64', 'camera-view-present-dof'])
    await r.unmount()
  })

  it('compares each run with the last: the tile hashes alternate between two targets, the rows pass reads both, every later pass is gated', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mountStarted()
    const seen: { name: string; target: THREE.RenderTarget | null; uniforms: Record<string, THREE.IUniform> }[] = []
    const realRender = gl!.render.bind(gl!)
    gl!.render = (sc, c) => {
      const m = (sc.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined
      seen.push({ name: m?.name ?? '', target: gl!.getRenderTarget(), uniforms: { ...(m?.uniforms ?? {}) } })
      realRender(sc, c)
    }
    await r.advanceFrames(1, 16)
    const hashTarget = () => seen.find((x) => x.name === 'dof-hash')!.target
    const rowInputs = () => {
      const u = seen.find((x) => x.name === 'dof-rows')!.uniforms
      return { now: u.now!.value as THREE.Texture, before: u.before!.value as THREE.Texture }
    }
    const first = rowInputs()
    expect(first.now).toBe((hashTarget() as THREE.WebGLRenderTarget).texture)
    expect(first.now).not.toBe(first.before)
    const gateIndex = seen.findIndex((x) => x.name === 'dof-gate')
    const gated = seen.slice(gateIndex + 1).filter((x) => x.name.startsWith('dof-'))
    // Every pass after the change test (in this scene: working scale 1, no blur circle large enough for the prefilter, so no mask or levels).
    expect(gated.map((x) => x.name)).toEqual(['dof-prep-colour', 'dof-prep-coc', 'dof-tiles', 'dof-dilate', 'dof-near-64', 'dof-far-64'])
    for (const x of gated) expect(x.uniforms.gate?.value, x.name).toBeTruthy()
    seen.length = 0
    await r.advanceFrames(1, 16)
    const second = rowInputs()
    expect(second.now).toBe(first.before)
    expect(second.before).toBe(first.now)
    await r.unmount()
  })

  it('half resolution on Medium and Low: 32 and 16 samples, the gathers into half-size targets', async () => {
    useEditorStore.setState({ viewLayout: 'camera', qualityTier: 'medium' })
    const r = await mountStarted()
    const renders = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    const near = renders.find((x) => x.material === 'dof-near-32')!
    const working = renders.find((x) => x.material === 'dof-prep-colour')!
    expect(near.target!.width).toBe(Math.ceil(working.target!.width / 2))
    expect(near.target!.height).toBe(Math.ceil(working.target!.height / 2))
    renders.length = 0
    await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ qualityTier: 'low' }))
    // A new tier's first frame presents the plain image (its gather programs compile with the follow-up frame).
    await r.advanceFrames(1, 16)
    await r.advanceFrames(1, 16)
    expect(renders.some((x) => x.material === 'dof-far-16')).toBe(true)
    await r.unmount()
  })

  it('a change of tier: one frame with the plain image while pending, then the new sample count runs; the old count\'s programs are released', async () => {
    useEditorStore.setState({ viewLayout: 'camera', dofPending: false })
    blurred()
    const r = await mountStarted()
    const materials = new Map<string, THREE.Material>()
    const realRender = gl!.render.bind(gl!)
    gl!.render = (sc, c) => {
      const m = (sc.children[0] as THREE.Mesh | undefined)?.material as THREE.Material | undefined
      if (m?.name.startsWith('dof-')) materials.set(m.name, m)
      realRender(sc, c)
    }
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    const far64 = materials.get('dof-far-64')!
    const near64 = materials.get('dof-near-64')!
    const disposed = vi.fn()
    far64.addEventListener('dispose', disposed)
    near64.addEventListener('dispose', disposed)
    materials.clear()
    invalidations = 0
    await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ qualityTier: 'medium' }))
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(false)
    expect(viewStats.dofSkipReason).toBe('first-frame')
    expect(useEditorStore.getState().dofPending).toBe(true)
    expect([...materials.keys()].filter((m) => m.startsWith('dof-'))).toEqual([])
    await afterPaint()
    expect(invalidations).toBeGreaterThanOrEqual(1)
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    expect(useEditorStore.getState().dofPending).toBe(false)
    expect(materials.has('dof-far-32')).toBe(true)
    expect(disposed).toHaveBeenCalledTimes(2)
    await r.unmount()
  })

  it('the image and depth of field are sized within the tier\'s budgets: a change of tier recomputes them', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    blurred()
    const r = await mountStarted()
    await r.advanceFrames(1, 16)
    const at = (tier: 'high' | 'medium' | 'low') => ({ dofScale: viewStats.dofWorkingWidth / viewStats.cameraImageWidth, image: viewStats.estimatedImageBytes, dof: viewStats.estimatedDofBytes, tier })
    const high = at('high')
    expect(high.dofScale).toBe(1)
    // Forcing a huge image scale is not needed: the budgets are the tier's, so the estimates (at the test canvas's small gate) are equal
    // across tiers for the image and smaller for depth of field at half resolution.
    for (const tier of ['medium', 'low'] as const) {
      await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ qualityTier: tier }))
      await r.advanceFrames(1, 16)
      await r.advanceFrames(1, 16)
      const now = at(tier)
      expect(now.image).toBe(high.image)
      expect(now.dof).toBeLessThan(high.dof)
    }
    await r.unmount()
  })

  it('skipped when no blur circle in view can reach a pixel: no pass runs; targets made earlier are freed after a moment, not at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      useEditorStore.setState({ viewLayout: 'camera' })
      const r = await mountStarted()
      const renders = recordRenders(gl!)
      await r.advanceFrames(1, 16)
      expect(viewStats.dofRan).toBe(true)
      expect(viewStats.dofTargets).toBeGreaterThan(0)
      // 8 mm at f/32 focused at 3 m: at infinity (nothing else is in view) the blur circle is 0.0007 mm, far under a pixel.
      await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 8, fNumber: 32 })))
      renders.length = 0
      await r.advanceFrames(1, 16)
      expect(renders.map((x) => x.material)).toEqual(['', 'camera-view-present'])
      expect(viewStats.dofRan).toBe(false)
      expect(viewStats.dofSkipReason).toBe('under-a-pixel')
      expect(viewStats.dofLargestPx).toBeLessThan(1)
      expect(viewStats.dofPassesLastFrame).toBe(0)
      // Kept for a moment (a focus pull across the threshold does not reallocate), then freed without a frame.
      expect(viewStats.dofTargets).toBeGreaterThan(0)
      vi.advanceTimersByTime(DOF_RELEASE_DELAY_MS - 1)
      expect(viewStats.dofTargets).toBeGreaterThan(0)
      vi.advanceTimersByTime(1)
      expect(viewStats.dofTargets).toBe(0)
      await r.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('toggled off it frees its targets at once, and on again makes them; the editor layout frees the image and depth of field', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    blurred()
    const r = await mountStarted()
    const targets = new Set<THREE.RenderTarget>()
    const realRender = gl!.render.bind(gl!)
    gl!.render = (s, c) => {
      const t = gl!.getRenderTarget()
      if (t) targets.add(t)
      realRender(s, c)
    }
    await r.advanceFrames(1, 16)
    const first = [...targets]
    const disposed = first.map((t) => vi.spyOn(t, 'dispose'))
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setDepthOfField(false))
    await r.advanceFrames(1, 16)
    expect(viewStats.dofTargets).toBe(0)
    // Every depth-of-field target freed; the image (the first target drawn into) kept.
    disposed.forEach((d, i) => expect(d, `target ${i}`).toHaveBeenCalledTimes(i === 0 ? 0 : 1))
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setDepthOfField(true))
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    expect(viewStats.dofTargets).toBeGreaterThan(0)
    // No camera view shown: the image goes too.
    await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ viewLayout: 'editor' }))
    await r.advanceFrames(1, 16)
    expect(disposed[0]).toHaveBeenCalledTimes(1)
    expect(viewStats.dofTargets).toBe(0)
    expect(viewStats.cameraImageWidth).toBe(0)
    await r.unmount()
  })

  it('its targets follow the gate: remade when its size changes, at the new size', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mountStarted()
    const renders = recordRenders(gl!)
    await r.advanceFrames(1, 16)
    const before = renders.find((x) => x.material === 'dof-prep-colour')!.target!
    const disposed = vi.spyOn(before, 'dispose')
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { sensorWidth: 24.89, sensorHeight: 18.66, sensorPreset: 'super-35' })))
    renders.length = 0
    await r.advanceFrames(1, 16)
    const after = renders.find((x) => x.material === 'dof-prep-colour')!.target!
    expect(after).not.toBe(before)
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(after.width).toBe(liveViews()!.device.gate!.width)
    expect(after.height).toBe(liveViews()!.device.gate!.height)
    await r.unmount()
  })

  it('"Blur limited" is set in the store when a blur circle in view is larger than drawn, and cleared when not', async () => {
    useEditorStore.setState({ viewLayout: 'camera' })
    // 135 mm f/1.4 focused at 2 m: at infinity 6.98 mm, 19% of the sensor width, over the maximum (8%).
    blurred()
    const r = await mountStarted()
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
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setDepthOfField(false))
    await r.advanceFrames(1, 16)
    expect(useEditorStore.getState().blurLimited).toBe(false)
    await r.unmount()
  })
})

describe('editor-only frames: the camera view presents the image it kept', () => {
  const blurred = () => S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 135, fNumber: 1.4, focusDistance: 2 }))
  /** Split, depth of field run and presented, nothing pending. */
  const started = async (withRequester = false, extra: ReactNode = null) => {
    useEditorStore.setState({ viewLayout: 'split', dofPending: false })
    blurred()
    const r = await mount(withRequester, extra)
    // The first frame presents the plain image and asks for the next once painted; that one runs depth of field.
    await r.advanceFrames(1, 16)
    await new Promise((done) => setTimeout(done, 40))
    await r.advanceFrames(1, 16)
    expect(viewStats.dofRan).toBe(true)
    return r
  }

  it('an orbit frame in split: one scene render (the editor view) and the kept image presented, no depth-of-field pass', async () => {
    const r = await started()
    const renders = recordRenders(gl!)
    requestEditorFrame()
    await r.advanceFrames(1, 16)
    const names = renders.map((x) => x.material)
    expect(viewStats.sceneRendersLastFrame).toBe(1)
    expect(viewStats.cameraRendersLastFrame).toBe(0)
    expect(viewStats.dofPassesLastFrame).toBe(0)
    expect(names.filter((m) => m.startsWith('dof-'))).toEqual([])
    // The present pass, then the editor view's scene render ('').
    expect(names).toEqual(['camera-view-present-dof', ''])
    // A frame nobody recorded asking for draws everything again.
    renders.length = 0
    await r.advanceFrames(1, 16)
    expect(viewStats.sceneRendersLastFrame).toBe(2)
    expect(viewStats.cameraRendersLastFrame).toBe(1)
    await r.unmount()
  })

  it('after an orbit, a document change draws the camera view again in the next frame', async () => {
    const r = await started(true)
    requestEditorFrame()
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame).toBe(0)
    requestEditorFrame()
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { fNumber: 2 })))
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame).toBe(1)
    expect(viewStats.sceneRendersLastFrame).toBe(2)
    await r.unmount()
  })

  // Each of these, arriving with an orbit's request, draws the camera view again.
  const changes: [string, () => void][] = [
    ['a node moves', () => S().apply((d) => void ((d.nodes.C as PlacedNode).transform.position.x += 0.1))],
    ['a camera setting', () => S().apply((d) => void Object.assign(d.nodes.C!, { focusDistance: 3 }))],
    ['the environment', () => S().apply((d) => void (d.environment.illuminanceLux = 1234))],
    ['the depth-of-field toggle', () => useEditorStore.getState().setDepthOfField(false)],
    ['the quality tier', () => useEditorStore.setState({ qualityTier: 'medium' })],
    ['the false-colour toggle', () => useEditorStore.getState().setFalseColour(true)],
    ['the editor view mode (Lit or Layout)', () => useEditorStore.setState({ viewMode: useEditorStore.getState().viewMode === 'lit' ? 'layout' : 'lit' })],
    ['the clay switch', () => useEditorStore.setState({ clay: !useEditorStore.getState().clay })],
    ['an object registered (a model or prop mounted)', () => void registerObject('extra', new THREE.Group())],
    ['an asset, texture or model finishing (requestFrame)', () => requestFrame()],
    ['react-three-fiber invalidate (a prop applied, a texture uploaded)', () => storeGet!().invalidate()],
    ['the context restored', () => fireCanvas('webglcontextrestored')],
    ['a change marked directly', () => markCameraViewDirty()],
  ]
  it.each(changes)('%s', async (name, change) => {
    const r = await started(true)
    requestEditorFrame()
    await ReactThreeTestRenderer.act(async () => change())
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame, name).toBe(1)
    await r.unmount()
  })

  it('a camera view with no camera to draw it with (its object not in the scene yet) forgets the kept image: a later orbit frame does not present the previous camera\'s picture', async () => {
    const r = await started()
    // Another camera of the same sensor (the same gate) becomes the one the view shows (it is selected) before its object is registered.
    await ReactThreeTestRenderer.act(async () => {
      S().apply((d) => {
        addNode(d, { ...createCamera('D'), id: 'D' })
        d.activeCameraId = 'D'
      })
      useEditorStore.setState({ selectedId: 'D' })
    })
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame).toBe(0)
    const renders = recordRenders(gl!)
    requestEditorFrame()
    await r.advanceFrames(1, 16)
    expect(renders.map((x) => x.material).filter((m) => m.startsWith('camera-view-present'))).toEqual([])
    expect(viewStats.cameraRendersLastFrame).toBe(0)
    await r.unmount()
  })

  // THE LIMIT (documented in src/engine/frames.ts): react-three-fiber asks for a frame after applying a prop only when none is pending
  // (`invalidateInstance` checks `internal.frames === 0`), so a prop driven by a component's own state, committed while an orbit's frame is
  // pending, never reaches the wrapped invalidate. Every scene prop in the app comes from a store (FrameRequester asks for those) or asks
  // with requestFrame() itself; a component that changes a scene prop from its own state must call requestFrame() too.
  describe('a scene prop changed from a component\'s own state while an orbit frame is pending', () => {
    const local: { setShown: ((v: boolean) => void) | null } = { setShown: null }
    const pendingFrame = () => void ((storeGet!() as unknown as { internal: { frames: number } }).internal.frames = 1)
    function LocalProp({ ask }: { ask: boolean }) {
      const [shown, setter] = useState(true)
      useEffect(() => {
        local.setShown = (v) => {
          setter(v)
          if (ask) requestFrame()
        }
      }, [ask])
      return (
        <mesh visible={shown} position={[0, 1.5, 0]}>
          <boxGeometry />
          <meshBasicMaterial />
        </mesh>
      )
    }

    it('without requestFrame: the camera view keeps its image (the documented limit)', async () => {
      const r = await started(true, <LocalProp ask={false} />)
      requestEditorFrame()
      // The orbit's frame is pending, as react-three-fiber's invalidate records it with frameloop="demand" (the test renderer's 'never' does not).
      pendingFrame()
      const before = invalidations
      await ReactThreeTestRenderer.act(async () => local.setShown!(false))
      // React applied the prop, but react-three-fiber did not call the (wrapped) invalidate: a frame was already pending.
      expect(invalidations).toBe(before)
      await r.advanceFrames(1, 16)
      expect(viewStats.cameraRendersLastFrame).toBe(0)
      await r.unmount()
    })

    it('with requestFrame, as the rule asks: drawn again', async () => {
      const r = await started(true, <LocalProp ask />)
      requestEditorFrame()
      pendingFrame()
      await ReactThreeTestRenderer.act(async () => local.setShown!(false))
      await r.advanceFrames(1, 16)
      expect(viewStats.cameraRendersLastFrame).toBe(1)
      await r.unmount()
    })
  })

  describe('camera settings: no shadow redraw; exposure alone presents the kept image', () => {
    /** Started in split with FrameRequester, ShadowFitter and a shadow-casting light, past the first shadow redraw. */
    const withShadows = async () => {
      const r = await started(true, (
        <>
          <ShadowFitter />
          <directionalLight castShadow position={[2, 4, 1]} />
        </>
      ))
      gl!.shadowMap.enabled = true
      gl!.shadowMap.autoUpdate = false
      await ReactThreeTestRenderer.act(async () => requestFrame())
      await r.advanceFrames(1, 16)
      expect(viewStats.shadowPassesLastFrame).toBe(1)
      await r.advanceFrames(1, 16)
      expect(viewStats.shadowPassesLastFrame).toBe(0)
      return r
    }
    const presentExposures = (renderer: THREE.WebGLRenderer) => {
      const seen: number[] = []
      const realRender = renderer.render.bind(renderer)
      renderer.render = (sc, c) => {
        const m = (sc.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined
        if (m?.name.startsWith('camera-view-present')) seen.push(m.uniforms.exposure!.value as number)
        realRender(sc, c)
      }
      return seen
    }

    const exposureEdits: [string, Record<string, unknown>][] = [
      ['ISO', { iso: 1600 }],
      ['shutter angle', { shutterAngle: 90 }],
      ['frame rate', { frameRate: 48 }],
      ['ND', { ndStops: 2 }],
    ]
    it.each(exposureEdits)('%s: the kept image presented with the new exposure, no camera scene render, no depth of field, no shadow pass', async (name, patch) => {
      const r = await withShadows()
      const before = viewStats.cameraRenders
      const exposures = presentExposures(gl!)
      await ReactThreeTestRenderer.act(async () => S().apply((d) => updateNode(d, null, 'C', patch)))
      await r.advanceFrames(1, 16)
      expect(viewStats.cameraRenders - before, name).toBe(0)
      expect(viewStats.cameraRendersLastFrame).toBe(0)
      expect(viewStats.dofPassesLastFrame).toBe(0)
      expect(viewStats.shadowPassesLastFrame).toBe(0)
      expect(viewStats.sceneRendersLastFrame).toBe(1) // the editor view
      const c = S().doc.nodes.C as CameraNode
      expect(exposures).toEqual([cameraExposureScale(cameraEv100(c.fNumber, shutterSeconds(c.shutterAngle, c.frameRate), c.iso, c.ndStops))])
      await r.unmount()
    })

    const opticsEdits: [string, Record<string, unknown>][] = [
      ['focus', { focusDistance: 2.5 }],
      ['focal length', { focalLength: 100 }],
      ['aperture', { fNumber: 2 }],
      ['sensor', { sensorPreset: 'super-35', sensorWidth: 24.89, sensorHeight: 18.66 }],
    ]
    it.each(opticsEdits)('%s: the camera view drawn again, but no shadow pass', async (name, patch) => {
      const r = await withShadows()
      await ReactThreeTestRenderer.act(async () => S().apply((d) => updateNode(d, null, 'C', patch)))
      await r.advanceFrames(1, 16)
      expect(viewStats.cameraRendersLastFrame, name).toBe(1)
      expect(viewStats.shadowPassesLastFrame).toBe(0)
      await r.unmount()
    })

    it('a camera moved: the shadows are drawn again (any other change still redraws them)', async () => {
      const r = await withShadows()
      await ReactThreeTestRenderer.act(async () => S().apply((d) => void ((d.nodes.C as PlacedNode).transform.position.x += 0.5)))
      await r.advanceFrames(1, 16)
      expect(viewStats.cameraRendersLastFrame).toBe(1)
      expect(viewStats.shadowPassesLastFrame).toBe(1)
      await r.unmount()
    })
  })

  it('a legend re-measure while false colour is off (a font swap, a resize) neither asks for a frame nor redraws the camera view', async () => {
    const r = await started(true)
    const before = viewStats.frames
    await ReactThreeTestRenderer.act(async () => setLegendRoom({ strip: 91, side: { width: 250, height: 260 } }))
    requestEditorFrame()
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame).toBe(0)
    expect(viewStats.frames).toBe(before + 1)
    setLegendRoom(null)
    await r.unmount()
  })

  it('a new view size (the gate changes) draws it again even when only an orbit asked', async () => {
    const r = await started()
    requestEditorFrame()
    // Without FrameRequester the document change itself marks nothing: the rectangles do.
    await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { sensorWidth: 24.89, sensorHeight: 18.66, sensorPreset: 'super-35' })))
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame).toBe(1)
    await r.unmount()
  })

  it('shadow maps due on an orbit frame are left to the editor view\u2019s render, the frame\u2019s only scene render', async () => {
    const r = await started()
    gl!.shadowMap.enabled = true
    gl!.shadowMap.autoUpdate = false
    gl!.shadowMap.needsUpdate = true
    requestEditorFrame()
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRendersLastFrame).toBe(0)
    expect(viewStats.sceneRendersLastFrame).toBe(1)
    // The present pass does not touch the shadow maps: the editor view's render still finds them due (three draws them in it).
    expect(gl!.shadowMap.needsUpdate).toBe(true)
    await r.unmount()
  })
})

describe('false colour', () => {
  /** The display pass's false-colour uniform at each of its renders. */
  function recordFalseColour(renderer: THREE.WebGLRenderer) {
    const seen: boolean[] = []
    const realRender = renderer.render.bind(renderer)
    renderer.render = (s, c) => {
      const m = (s.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined
      if (m?.name.startsWith('camera-view-present')) seen.push(m.uniforms.falseColour!.value as boolean)
      realRender(s, c)
    }
    return seen
  }

  it('reaches the display pass only while on; the editor view is drawn with exactly the same state either way', async () => {
    useEditorStore.setState({ viewLayout: 'split', depthOfField: false })
    const r = await mount()
    const renderer = gl!
    renderer.toneMappingExposure = 0.0123
    renderer.setClearColor(0x123456, 0.25)
    const flags = recordFalseColour(renderer)
    const renders = recordRenders(renderer)
    await r.advanceFrames(1, 16)
    const off = renders.at(-1)!
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setFalseColour(true))
    renders.length = 0
    await r.advanceFrames(1, 16)
    const on = renders.at(-1)!
    expect(flags).toEqual([false, true])
    // The editor render: same target, tone mapping, exposure, clear colour and viewport.
    expect(on).toEqual(off)
    expect(renderer.toneMappingExposure).toBe(0.0123)
    await r.unmount()
  })

  it('the legend takes room in the camera view, never over the gate, only while false colour is on and a camera view is shown', async () => {
    useEditorStore.setState({ viewLayout: 'camera', depthOfField: false })
    const r = await mount()
    await r.advanceFrames(1, 16)
    expect(liveViews()!.device.legend ?? null).toBeNull()
    expect(liveViews()!.css.legend).toBeNull()
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setFalseColour(true))
    await r.advanceFrames(1, 16)
    const views = liveViews()!
    const legend = views.device.legend!.rect
    const gate = views.device.gate!
    const camera = views.device.camera!
    expect(legend.y >= gate.y + gate.height || legend.x >= gate.x + gate.width).toBe(true)
    expect(legend.y + legend.height).toBeLessThanOrEqual(camera.y + camera.height)
    expect(views.css.legend).not.toBeNull()
    await ReactThreeTestRenderer.act(async () => useEditorStore.getState().setViewLayout('editor'))
    await r.advanceFrames(1, 16)
    expect(liveViews()!.css.legend).toBeNull()
    await r.unmount()
  })
})

describe('the camera grid (M3 Task 6 fix round)', () => {
  const blur = { focalLength: 135, fNumber: 1.4, focusDistance: 2 }
  /** Cameras C and C2 (both blurred), C3.. as asked, each with an object; the camera layout shows them as a grid. */
  async function mountGrid(extra = 1, size?: { width: number; height: number }) {
    const ids = Array.from({ length: extra }, (_, i) => `C${i + 2}`)
    S().apply((d) => {
      Object.assign(d.nodes.C!, blur)
      for (const id of ids) addNode(d, { ...createCamera(id), id, ...blur })
    })
    useEditorStore.setState({ viewLayout: 'camera' })
    const r = await mount(false, ids.map((id) => <CameraNodeObject key={id} id={id} />), size)
    await r.advanceFrames(1, 16)
    await new Promise((res) => setTimeout(res, 40))
    await r.advanceFrames(1, 16)
    return r
  }

  it('a tile whose depth of field is skipped frees its targets after DOF_RELEASE_DELAY_MS, while another tile runs it (review I3)', async () => {
    const r = await mountGrid()
    expect(liveViews()!.tiles!.map((t) => t.cameraId)).toEqual(['C', 'C2'])
    expect(cameraSlotStats().map((s) => s.dofRan)).toEqual([true, true])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // C: 8 mm at f/32, so its blur is under a pixel: skipped. C2 (drawn after it) still runs.
      await ReactThreeTestRenderer.act(async () => S().apply((d) => void Object.assign(d.nodes.C!, { focalLength: 8, fNumber: 32 })))
      await r.advanceFrames(1, 16)
      const [c, c2] = cameraSlotStats()
      expect(c!.dofRan).toBe(false)
      expect(c2!.dofRan).toBe(true)
      expect(c!.dofTargets).toBeGreaterThan(0)
      vi.advanceTimersByTime(DOF_RELEASE_DELAY_MS)
      expect(cameraSlotStats()[0]!.dofTargets).toBe(0)
      expect(cameraSlotStats()[1]!.dofTargets).toBeGreaterThan(0)
      // The frame's statistics are the shown tiles' together.
      expect(viewStats.dofTargets).toBe(cameraSlotStats()[1]!.dofTargets)
    } finally {
      vi.useRealTimers()
    }
    await r.unmount()
  })

  it('the tiles share one view’s budget: together they never hold more than a single view may (review I1)', async () => {
    // Low (64 MiB for the image) on a large canvas: alone, each 1200 x 800 tile would take 4x MSAA (57.6 MiB) and the four 230 MiB.
    useEditorStore.setState({ qualityTier: 'low' })
    const r = await mountGrid(3, { width: 2400, height: 1600 })
    const stats = cameraSlotStats()
    expect(stats).toHaveLength(4)
    const budgets = cameraBudgets(useEditorStore.getState().qualityTier, deviceClass())
    for (const s of stats) {
      expect(s.imageBytes).toBeLessThanOrEqual(budgets.imageBudgetBytes / 4)
      expect(s.dofBytes).toBeLessThanOrEqual(budgets.dofBudgetBytes / 4)
    }
    expect(viewStats.estimatedImageBytes).toBe(stats.reduce((n, s) => n + s.imageBytes, 0))
    expect(viewStats.estimatedDofBytes).toBe(stats.reduce((n, s) => n + s.dofBytes, 0))
    expect(viewStats.estimatedImageBytes).toBeLessThanOrEqual(budgets.imageBudgetBytes)
    expect(viewStats.estimatedDofBytes).toBeLessThanOrEqual(budgets.dofBudgetBytes)
    await r.unmount()
  })

  it('a scene with 5 cameras (an older or imported file) shows the single view, not a grid of the first 4 (review M2)', async () => {
    const r = await mountGrid(4)
    expect(liveViews()!.tiles ?? null).toBeNull()
    expect(liveViews()!.device.gate).not.toBeNull()
    expect(cameraSlotStats()).toHaveLength(1)
    await r.unmount()
  })
})

describe('the tests’ reads of the camera view (fix round 2)', () => {
  it('after a change of the camera’s exposure alone (a kept-image frame), the reads use the new exposure, as the picture does', async () => {
    useEditorStore.setState({ viewLayout: 'camera', depthOfField: false })
    const r = await mount(true)
    await r.advanceFrames(2, 16)
    const probe = cameraImage()!
    const at = (iso: number) => cameraExposureScale(cameraEv100(2.8, 1 / 48, iso, 0))
    expect(probe.exposure()).toBeCloseTo(at(800), 12)
    // ISO alone: an editor-only frame, which presents the kept image at the new exposure.
    const renders = viewStats.cameraRenders
    await ReactThreeTestRenderer.act(async () => S().apply((d) => updateNode(d, null, 'C', { iso: 400 })))
    await r.advanceFrames(1, 16)
    expect(viewStats.cameraRenders).toBe(renders)
    expect(probe.exposure()).toBeCloseTo(at(400), 12)
    await r.unmount()
  })
})
