import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { CameraNode } from '../../core/schema/types'
import { viewRects, type Rect, type ViewRects } from '../../core/view/viewRects'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { createDepthOfField, planDepthOfField, type DepthOfField, type DofPlan, type DofPlanInput, type DofRun } from '../effects/dof'
import { nearestContentM } from '../effects/nearestContent'
import { dofQuality, MAX_BLUR_FRACTION } from '../quality'
import { useResolvedNode } from '../../store/resolvedNode'
import { activeCameraExposure, activeCameraNode, prepareCineCamera, setActiveCameraNode } from './activeCamera'
import { createCameraView, type CameraView } from './cameraView'
import { fitEditorCamera, showLitLayer, takeAspectFromRenderer } from './cineCamera'
import { createSavedLook, enterCameraLook, leaveCameraLook, type SavedLook } from './viewLook'
import { liveViews, liveViewsOf, sameRects, setLiveViews } from './viewState'
import { setCameraImageProbe, setPresentProbe, setRenderNow, viewStats } from './viewStats'

/** Runs after every other frame callback (controls, shadow fitting, frame counting) and, being positive, replaces react-three-fiber's own render. */
const RENDER_PRIORITY = 1

/** Keeps the active camera node, resolved for the active shot, where the render loop reads it. */
function ActiveCameraNode() {
  const id = useDocumentStore((s) => s.doc.activeCameraId)
  const resolved = useResolvedNode(id ?? '')
  const node = resolved?.kind === 'camera' ? (resolved as CameraNode) : null
  useLayoutEffect(() => {
    setActiveCameraNode(node)
    return () => setActiveCameraNode(null)
  }, [node])
  return null
}

/** Everything one frame needs that is made once: nothing is allocated while drawing. */
type FrameContext = {
  view: CameraView
  saved: SavedLook
  clearColour: THREE.Color
  /** The inputs the rectangles were last computed from, so they are recomputed (and published) only when one changes. */
  key: number[]
  rects: ViewRects | null
  shadowPasses: number
  sceneRenders: number
  /** Depth of field, made the first time it runs. */
  dof: DepthOfField | null
  /** The nearest content in the camera's view this frame (m), measured while the camera look is on; Infinity when not measured. */
  nearestM: number
  /** Depth of field's decision and inputs, reused every frame. */
  plan: DofPlan
  planInput: DofPlanInput
  run: DofRun
  /** What the last camera-view frame presented, for the browser tests' reads (one object, updated in place). */
  presented: { texture: THREE.Texture | null; width: number; height: number }
}

const BLACK = new THREE.Color(0x000000)

/** Sets viewport and scissor to a device-pixel rectangle counted from the top (three.js wants CSS pixels counted from the bottom). */
function setRect(gl: THREE.WebGLRenderer, r: Rect, bufferHeight: number, ratio: number): void {
  const x = r.x / ratio
  const y = (bufferHeight - r.y - r.height) / ratio
  gl.setViewport(x, y, r.width / ratio, r.height / ratio)
  gl.setScissor(x, y, r.width / ratio, r.height / ratio)
}

/**
 * The orbit controls pan by the canvas element's height (three-stdlib's OrbitControls divides by `clientHeight`), but the editor view may be
 * shorter (stacked split): scale their pan speed so the scene under the finger follows the finger. Rotation is per pixel and unaffected.
 */
function matchPanToEditor(controls: RootState['controls'], elementHeight: number, editorHeight: number): void {
  const c = controls as { panSpeed?: number } | null
  if (!c || c.panSpeed === undefined || editorHeight <= 0) return
  const speed = elementHeight / editorHeight
  if (c.panSpeed !== speed) c.panSpeed = speed
}

const nonEmpty = (r: Rect | null): r is Rect => r !== null && r.width > 0 && r.height > 0

/** One scene render, counting a shadow-map pass when this render drew the maps. */
function renderScene(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, ctx: FrameContext): void {
  const due = gl.shadowMap.enabled && gl.shadowMap.needsUpdate
  gl.render(scene, camera)
  ctx.sceneRenders++
  if (due && !gl.shadowMap.needsUpdate) ctx.shadowPasses++
}

function updateRects(state: RootState, ctx: FrameContext, node: CameraNode | null): ViewRects {
  const { gl, size } = state
  const layout = useEditorStore.getState().viewLayout
  const ratio = gl.getPixelRatio()
  const bufferWidth = gl.domElement.width
  const bufferHeight = gl.domElement.height
  const aspect = node ? node.sensorWidth / node.sensorHeight : -1
  const layoutCode = layout === 'editor' ? 0 : layout === 'camera' ? 1 : 2
  const k = ctx.key
  if (ctx.rects && k[0] === layoutCode && k[1] === size.width && k[2] === size.height && k[3] === ratio && k[4] === bufferWidth && k[5] === bufferHeight && k[6] === aspect) return ctx.rects
  k[0] = layoutCode
  k[1] = size.width
  k[2] = size.height
  k[3] = ratio
  k[4] = bufferWidth
  k[5] = bufferHeight
  k[6] = aspect
  const rects = viewRects({ layout, cssWidth: size.width, cssHeight: size.height, pixelRatio: ratio, bufferWidth, bufferHeight, sensorAspect: node ? aspect : null })
  ctx.rects = rects
  const live = liveViews()
  if (!live || live.pixelRatio !== ratio || !sameRects(live.device, rects)) setLiveViews(liveViewsOf(rects, ratio))
  return rects
}

/**
 * Draws one frame: the editor view into its rectangle, then the camera view into its own (black bars, the image in the sensor gate).
 * Scene renders: at most two (metering is done outside frames). The renderer's state is put back as it was found.
 */
function renderViews(state: RootState, ctx: FrameContext): void {
  const { gl, scene, camera, size } = state
  const node = activeCameraNode()
  const rects = updateRects(state, ctx, node)
  const bufferHeight = gl.domElement.height
  const ratio = gl.getPixelRatio()
  const autoClear = gl.autoClear
  const toneMapping = gl.toneMapping
  const exposure = gl.toneMappingExposure
  const clearAlpha = gl.getClearAlpha()
  gl.getClearColor(ctx.clearColour)
  ctx.shadowPasses = 0
  ctx.sceneRenders = 0
  // Each rectangle is cleared explicitly; three.js would otherwise clear the whole canvas before every render.
  gl.autoClear = false
  gl.setScissorTest(true)
  try {
    // The camera view first, so its passes run before the editor view is drawn (and a frame never ends on a bare clear).
    if (nonEmpty(rects.camera)) {
      gl.setRenderTarget(null)
      setRect(gl, rects.camera, bufferHeight, ratio)
      gl.setClearColor(BLACK, 1)
      gl.clear() // the bars
      const cine = nonEmpty(rects.gate) ? prepareCineCamera() : null
      if (cine && rects.gate) renderCameraView(state, ctx, cine, rects.gate, bufferHeight, ratio, toneMapping)
    }
    if (nonEmpty(rects.editor) && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const editorCamera = camera as THREE.PerspectiveCamera
      fitEditorCamera(editorCamera, rects.editor)
      matchPanToEditor(state.controls, size.height, rects.editor.height / ratio)
      showLitLayer(editorCamera, useEditorStore.getState().viewMode === 'lit')
      gl.setRenderTarget(null)
      setRect(gl, rects.editor, bufferHeight, ratio)
      // The camera view cleared with its own colour: the editor view clears and draws with the renderer's as it was found.
      gl.setClearColor(ctx.clearColour, clearAlpha)
      gl.toneMapping = toneMapping
      gl.toneMappingExposure = exposure
      gl.clear()
      renderScene(gl, scene, camera, ctx)
    }
  } finally {
    gl.setRenderTarget(null)
    gl.setScissorTest(false)
    gl.setViewport(0, 0, size.width, size.height)
    gl.setScissor(0, 0, size.width, size.height)
    gl.autoClear = autoClear
    gl.toneMapping = toneMapping
    gl.toneMappingExposure = exposure
    gl.setClearColor(ctx.clearColour, clearAlpha)
  }
  viewStats.frames++
  viewStats.sceneRendersLastFrame = ctx.sceneRenders
  viewStats.shadowPassesLastFrame = ctx.shadowPasses
  viewStats.shadowPasses += ctx.shadowPasses
  viewStats.maxShadowPassesInAFrame = Math.max(viewStats.maxShadowPassesInAFrame, ctx.shadowPasses)
}

/**
 * The camera view: the scene through the active camera, in the camera's look (Lit, real materials, no editor objects), into the offscreen
 * image of scene-linear radiance (no exposure, no tone mapping), then presented into the gate rectangle.
 */
function renderCameraView(state: RootState, ctx: FrameContext, cine: THREE.PerspectiveCamera, gate: Rect, bufferHeight: number, ratio: number, editorToneMapping: THREE.ToneMapping): void {
  const { gl, scene } = state
  const node = activeCameraNode()
  const dofOn = useEditorStore.getState().depthOfField
  // The editor view is drawn after this one, with the viewer's exposure: whatever is changed here is put back before returning.
  const editorExposure = gl.toneMappingExposure
  const image = ctx.view.image(gate.width, gate.height)
  viewStats.cameraImageWidth = image ? image.width : 0
  viewStats.cameraImageHeight = image ? image.height : 0
  enterCameraLook(scene, ctx.saved)
  try {
    if (image) {
      gl.toneMapping = THREE.NoToneMapping
      gl.toneMappingExposure = 1
      gl.setRenderTarget(image)
      gl.setClearColor(BLACK, 0) // alpha 0: what the scene draws writes coverage 1
      gl.clear()
      renderScene(gl, scene, cine, ctx)
      gl.setRenderTarget(null)
      // Measured here, while editor objects are hidden and world matrices are current; only when depth of field is on (off costs nothing).
      ctx.nearestM = dofOn && node ? nearestContentM(scene, cine, node.sensorWidth, node.sensorHeight, node.focalLength) : Infinity
    } else {
      // No half-float target here: drawn straight into the gate, exposed and tone-mapped by the renderer as the editor view is.
      setRect(gl, gate, bufferHeight, ratio)
      gl.toneMapping = editorToneMapping
      gl.toneMappingExposure = activeCameraExposure()
      gl.setClearColor(BLACK, 1)
      gl.clear()
      renderScene(gl, scene, cine, ctx)
    }
  } finally {
    leaveCameraLook(scene, ctx.saved)
    gl.setRenderTarget(null)
    gl.toneMapping = editorToneMapping
    gl.toneMappingExposure = editorExposure
  }
  if (!image) {
    noteDepthOfField(ctx, null, 'unavailable')
    return
  }
  const shown = node ? depthOfField(gl, ctx, image, node, cine, dofOn) : image.texture
  ctx.presented.texture = shown
  ctx.presented.width = image.width
  ctx.presented.height = image.height
  setRect(gl, gate, bufferHeight, ratio)
  ctx.view.present(gl, shown, activeCameraExposure())
}

/**
 * Depth of field between the scene render and the presentation: returns the image to present (the blurred one, or `image` itself when depth
 * of field is off, unavailable, or could not change any pixel by a whole pixel, in which case no pass runs and nothing is allocated).
 */
function depthOfField(gl: THREE.WebGLRenderer, ctx: FrameContext, image: THREE.WebGLRenderTarget, node: CameraNode, cine: THREE.PerspectiveCamera, on: boolean): THREE.Texture {
  const input = ctx.planInput
  const lens = input.lens
  lens.focalLength = node.focalLength
  lens.fNumber = node.fNumber
  lens.focusDistance = node.focusDistance
  lens.sensorWidth = node.sensorWidth
  input.enabled = on
  input.nearestM = ctx.nearestM
  input.imageWidthPx = image.width
  const plan = planDepthOfField(input, ctx.plan)
  viewStats.dofNearestM = ctx.nearestM
  viewStats.dofLargestPx = plan.largestPx
  viewStats.dofMaxDiameterPx = plan.maxDiameterPx
  if (!plan.run) {
    noteDepthOfField(ctx, null, plan.reason)
    return image.texture
  }
  ctx.dof ??= createDepthOfField(gl)
  const run = ctx.run
  run.lens = lens
  run.near = cine.near
  run.far = cine.far
  run.maxDiameterPx = plan.maxDiameterPx
  run.largestReachPx = Math.min(plan.largestPx, plan.maxDiameterPx) / 2 + 0.5
  run.quality = dofQuality(useEditorStore.getState().qualityTier)
  const out = ctx.dof.apply(gl, image, run)
  noteDepthOfField(ctx, plan.limited, null)
  return out
}

/** Records what depth of field did this frame; tells the editor store when "Blur limited" changes (a DOM note shows it). */
function noteDepthOfField(ctx: FrameContext, limited: boolean | null, reason: string | null): void {
  const ran = limited !== null
  viewStats.dofRan = ran
  viewStats.dofPassesLastFrame = ran && ctx.dof ? ctx.dof.passes : 0
  viewStats.dofSkipReason = reason
  viewStats.dofTargets = ctx.dof ? ctx.dof.targets() : 0
  viewStats.blurLimited = limited === true
  if (useEditorStore.getState().blurLimited !== viewStats.blurLimited) useEditorStore.setState({ blurLimited: viewStats.blurLimited })
}

/** The browser tests' reads of the camera view's image and blur circles (outside frames; they read pixels back). */
function cameraImageProbe(get: () => RootState, ctx: FrameContext) {
  const dof = () => (ctx.dof ??= createDepthOfField(get().gl))
  return {
    blurCircleAt: (x: number, y: number) => (viewStats.dofRan && ctx.dof ? ctx.dof.blurCircleAt(get().gl, x, y) : null),
    probeBlurCircle: (lens: { focalLength: number; fNumber: number; focusDistance: number; sensorWidth: number }, objectM: number, imageWidthPx: number, maxDiameterPx: number) =>
      dof().probeBlurCircle(get().gl, lens, objectM, imageWidthPx, maxDiameterPx),
    readImage: (x: number, y: number, width: number, height: number) => {
      const p = ctx.presented
      return p.texture ? dof().readTexture(get().gl, p.texture, p.height, x, y, width, height) : null
    },
  }
}

/**
 * Owns the frame: draws the editor view, the camera view, or both, on the one canvas, according to the editor's `viewLayout`, and keeps the
 * rectangles it drew in published for pointer input, overlays and tests. Mounted once inside the canvas.
 */
export function ViewLayout() {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const get = useThree((s) => s.get)
  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const ctx = useMemo<FrameContext>(
    () => ({
      view: createCameraView(gl),
      saved: createSavedLook(),
      clearColour: new THREE.Color(),
      key: [],
      rects: null,
      shadowPasses: 0,
      sceneRenders: 0,
      dof: null,
      nearestM: Infinity,
      plan: { run: false, reason: null, largestPx: 0, maxDiameterPx: 0, limited: false },
      planInput: { enabled: true, available: true, lens: { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }, nearestM: Infinity, imageWidthPx: 1, maxFraction: MAX_BLUR_FRACTION },
      run: { lens: { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }, near: 0.05, far: 500, maxDiameterPx: 8, largestReachPx: 4.5, quality: dofQuality('high') },
      presented: { texture: null, width: 0, height: 0 },
    }),
    [gl],
  )
  useEffect(() => {
    useEditorStore.setState({ depthOfFieldUnavailable: ctx.view.format.kind !== 'half-float' })
    return () => {
      ctx.view.dispose()
      ctx.dof?.dispose()
      ctx.dof = null
      ctx.presented.texture = null
    }
  }, [ctx])
  // The editor camera's aspect is the editor rectangle's, set here each frame: react-three-fiber must not set it to the canvas's.
  useLayoutEffect(() => takeAspectFromRenderer(camera), [camera])
  // Lights and the Lit ground are on their own layer: the editor view sees them in Lit view only (set here too, not only in a frame, so a
  // metering read right after a view change sees the right lights).
  useLayoutEffect(() => showLitLayer(camera, lit), [camera, lit])
  useEffect(() => {
    setRenderNow(() => renderViews(get(), ctx))
    setPresentProbe(ctx.view.format.kind === 'half-float' ? (texel, exposure) => ctx.view.probe(get().gl, texel, exposure) : null)
    setCameraImageProbe(ctx.view.format.kind === 'half-float' ? cameraImageProbe(get, ctx) : null)
    return () => {
      setRenderNow(null)
      setPresentProbe(null)
      setCameraImageProbe(null)
      setLiveViews(null)
    }
  }, [get, ctx])
  useFrame((state) => renderViews(state, ctx), RENDER_PRIORITY)
  return <ActiveCameraNode />
}
