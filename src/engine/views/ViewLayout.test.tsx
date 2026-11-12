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
  useEditorStore.setState({ viewLayout: 'split' })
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
  // The camera view is rendered by the active camera's lens: 35 mm on full frame by default.
  expect((image!.camera as THREE.PerspectiveCamera).aspect).toBeCloseTo(1.5, 9)
  expect((image!.camera as THREE.PerspectiveCamera).getWorldPosition(new THREE.Vector3()).toArray()).toEqual([0, 1.5, 4])
  await r.unmount()
})

it('reallocates the image only when the gate changes size, and frees it then and on unmount', async () => {
  useEditorStore.setState({ viewLayout: 'camera' })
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
