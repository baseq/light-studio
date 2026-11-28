import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { CameraNode } from '../../core/schema/types'
import { FALSE_COLOUR_BANDS } from '../../core/optics/falseColour'
import { falseColourLegendSize, viewRects, type Rect, type ViewRects } from '../../core/view/viewRects'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore, type QualityTier } from '../../store/editorStore'
import { cameraViewBudget, type CameraBudget } from '../../core/view/cameraBudget'
import { cameraBudgets, type DeviceClass } from '../../core/view/quality'
import { deviceClass } from '../deviceClass'
import { createDepthOfField, planDepthOfField, type DepthOfField, type DofLayers, type DofPlan, type DofPlanInput, type DofRun } from '../effects/dof'
import { nearestContentM } from '../effects/nearestContent'
import { hideCameraHelpersAround } from '../cameraHelpers'
import { markCameraViewDirty, takeFrameCause } from '../frames'
import { dofQuality, tierSettings } from '../quality'
import { useResolvedNode } from '../../store/resolvedNode'
import { activeCameraExposure, activeCameraNode, prepareCineCamera, setActiveCameraNode } from './activeCamera'
import { createCameraView, type CameraView } from './cameraView'
import { cssForDevicePx } from './deviceRect'
import { fitEditorCamera, showLitLayer, takeAspectFromRenderer } from './cineCamera'
import { createSavedLook, enterCameraLook, leaveCameraLook, type SavedLook } from './viewLook'
import { legendRoom } from './legendRoom'
import { createSavedPlanLook, drawPlan, type SavedPlanLook } from '../plan/planLook'
import { notePlanFrame, planCamera } from '../plan/planScene'
import { liveViews, liveViewsOf, sameRects, setLiveViews } from './viewState'
import { forcedDofWorkingScale, forcedImageScale, setCameraImageProbe, setPresentProbe, setRenderNow, viewStats } from './viewStats'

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
  presented: { image: THREE.WebGLRenderTarget | null; layers: DofLayers | null }
  /** The memory budget for the current gate, and what it was computed from. */
  budget: CameraBudget | null
  budgetKey: number[]
  /** Pending release of depth of field's targets after it stayed skipped. */
  releaseTimer: ReturnType<typeof setTimeout> | null
  /**
   * Whether depth of field has had its first frame: the very first presents the plain image and leaves its passes to the next. So does the
   * first with another sample count (a new quality tier compiles its gather programs).
   */
  dofStarted: boolean
  /** The sample count depth of field's first frame was deferred for (its programs then compiled on the next). */
  dofSamples: number
  /** Whether this frame may present the kept camera image (taken at the frame's start: asked for by editor-only sources alone). */
  keepCamera: boolean
  /** The rectangles the kept camera image was drawn for: a frame with other rectangles draws it again. */
  keptRects: ViewRects | null
  /** The editor camera's world position this frame (reused). */
  eye: THREE.Vector3
  /** What the plan's look changed on the scene, to put back (reused). */
  planSaved: SavedPlanLook
}

const BLACK = new THREE.Color(0x000000)

/** The false-colour legend's room before the legend has measured its content (from the core table's length). */
const LEGEND_FALLBACK = falseColourLegendSize(FALSE_COLOUR_BANDS.length)
/** The frame key's legend room while no legend is shown. */
const NO_LEGEND = { side: { width: 0, height: 0 }, strip: 0 }

/** Whether the camera view shows false colour this frame: asked for, a camera view shown, and a display pass to do it (not 'direct'). */
function falseColourShown(ctx: FrameContext): boolean {
  const e = useEditorStore.getState()
  return e.falseColour && e.viewLayout !== 'editor' && ctx.view.format.kind === 'half-float'
}

/**
 * Sets viewport and scissor to a device-pixel rectangle counted from the top (three.js wants CSS pixels counted from the bottom), in values
 * that come back as exactly these device pixels at any pixel ratio (`cssForDevicePx`).
 */
function setRect(gl: THREE.WebGLRenderer, r: Rect, bufferHeight: number, ratio: number): void {
  const x = cssForDevicePx(r.x, ratio)
  const y = cssForDevicePx(bufferHeight - r.y - r.height, ratio)
  const w = cssForDevicePx(r.width, ratio)
  const h = cssForDevicePx(r.height, ratio)
  gl.setViewport(x, y, w, h)
  gl.setScissor(x, y, w, h)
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
  // The legend takes room beside or under the gate (never over it) while false colour is shown.
  const legend = falseColourShown(ctx) ? 1 : 0
  // The room only matters while the legend is shown: while it is off a re-measure must not make new rectangles (or a camera redraw).
  const room = legend ? legendRoom() ?? LEGEND_FALLBACK : NO_LEGEND
  const k = ctx.key
  if (
    ctx.rects &&
    k[0] === layoutCode &&
    k[1] === size.width &&
    k[2] === size.height &&
    k[3] === ratio &&
    k[4] === bufferWidth &&
    k[5] === bufferHeight &&
    k[6] === aspect &&
    k[7] === legend &&
    k[8] === room.strip &&
    k[9] === room.side.width &&
    k[10] === room.side.height
  )
    return ctx.rects
  k[7] = legend
  k[8] = room.strip
  k[9] = room.side.width
  k[10] = room.side.height
  k[0] = layoutCode
  k[1] = size.width
  k[2] = size.height
  k[3] = ratio
  k[4] = bufferWidth
  k[5] = bufferHeight
  k[6] = aspect
  const rects = viewRects({ layout, cssWidth: size.width, cssHeight: size.height, pixelRatio: ratio, bufferWidth, bufferHeight, sensorAspect: node ? aspect : null, legend: legend ? room : null })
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
  // While the context is lost nothing can be drawn (three's render returns at once); the restore asks for a frame.
  if (gl.getContext().isContextLost()) return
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
  // Kept only when this frame was asked for by editor-only sources alone (taken at its start), the camera view was drawn before for the
  // same rectangles, and its image is still there. Anything else draws it again: the default is to draw.
  const keep = ctx.keepCamera && ctx.presented.image !== null && ctx.keptRects === rects
  ctx.keepCamera = false
  let cameraRenders = 0
  let drewPlan = false
  // Each rectangle is cleared explicitly; three.js would otherwise clear the whole canvas before every render.
  gl.autoClear = false
  gl.setScissorTest(true)
  try {
    // No camera view shown: its image and depth of field hold no memory.
    if (!nonEmpty(rects.camera) || !nonEmpty(rects.gate)) releaseCameraView(ctx)
    // The camera view first, so its passes run before the editor view is drawn (and a frame never ends on a bare clear).
    if (nonEmpty(rects.camera)) {
      gl.setRenderTarget(null)
      setRect(gl, rects.camera, bufferHeight, ratio)
      gl.setClearColor(BLACK, 1)
      gl.clear() // the bars
      if (keep && rects.gate) {
        // Nothing the camera sees changed: its kept image (and depth of field's layers) presented again, no scene render, no pass.
        setRect(gl, rects.gate, bufferHeight, ratio)
        viewStats.dofPassesLastFrame = 0
        ctx.view.present(gl, ctx.presented.image!.texture, activeCameraExposure(), ctx.presented.layers, falseColourShown(ctx))
      } else {
        const cine = nonEmpty(rects.gate) ? prepareCineCamera() : null
        if (cine && rects.gate) {
          renderCameraView(state, ctx, cine, rects.gate, bufferHeight, ratio, toneMapping)
          cameraRenders = 1
          ctx.keptRects = rects
        } else {
          // Nothing drawn (no camera object to draw with yet): the bars alone. What was presented before is another picture, which a later
          // editor-only frame must not present again, nor the tests' reads take for this one.
          forgetPresented(ctx)
          cancelPendingDof(ctx)
        }
      }
    }
    // The plan (M3): the editor rectangle drawn from straight above in the plan's look (see planLook.ts), with the plan camera.
    const plan = useEditorStore.getState().editorProjection === 'plan' ? planCamera() : null
    if (nonEmpty(rects.editor) && plan) {
      gl.setRenderTarget(null)
      setRect(gl, rects.editor, bufferHeight, ratio)
      ctx.sceneRenders += drawPlan(gl, scene, plan, useEditorStore.getState().planView, rects.editor.width / ratio, rects.editor.height / ratio, ratio, ctx.planSaved)
      drewPlan = true
    } else if (nonEmpty(rects.editor) && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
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
      // A camera's helper is not drawn while the editor camera is inside it (after Set from view it would cover the view).
      viewStats.camerasHiddenAroundEditor = hideCameraHelpersAround(editorCamera.getWorldPosition(ctx.eye))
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
  if (drewPlan) notePlanFrame()
  viewStats.sceneRendersLastFrame = ctx.sceneRenders
  viewStats.cameraRendersLastFrame = cameraRenders
  viewStats.cameraRenders += cameraRenders
  viewStats.shadowPassesLastFrame = ctx.shadowPasses
  viewStats.shadowPasses += ctx.shadowPasses
  viewStats.maxShadowPassesInAFrame = Math.max(viewStats.maxShadowPassesInAFrame, ctx.shadowPasses)
}

/** At a frame's start: whether it may present the kept camera image (asked for by editor-only sources alone). */
function noteFrameCause(ctx: FrameContext): void {
  ctx.keepCamera = takeFrameCause()
}

/** Forgets what the camera view last presented: no later frame presents it again (its targets are kept for reuse). */
function forgetPresented(ctx: FrameContext): void {
  ctx.presented.image = null
  ctx.presented.layers = null
  ctx.keptRects = null
}

/**
 * Depth of field's deferred first frame will not run for this view (it is gone, or has nothing to draw with): not pending, so "Rendering
 * depth of field…" does not stay up; and since its programs were never compiled, its next first frame is deferred again.
 */
function cancelPendingDof(ctx: FrameContext): void {
  if (!useEditorStore.getState().dofPending) return
  ctx.dofStarted = false
  setDofPending(false)
}

/** Frees the camera view's image and depth of field (nothing shows them); depth of field is no longer pending. */
function releaseCameraView(ctx: FrameContext): void {
  releaseDepthOfField(ctx)
  ctx.view.release()
  forgetPresented(ctx)
  cancelPendingDof(ctx)
  viewStats.cameraImageWidth = 0
  viewStats.cameraImageHeight = 0
  viewStats.estimatedImageBytes = 0
}

/** How long depth of field may stay skipped (blur under a pixel) before its targets are freed: a focus pull across the threshold keeps them. */
export const DOF_RELEASE_DELAY_MS = 2000

const TIER_CODE: Record<QualityTier, number> = { high: 0, medium: 1, low: 2 }

/**
 * The image's and depth of field's sizes for a gate, within the budgets of the quality tier on this device class (a touch device never
 * goes beyond Medium's): recomputed only when the gate, the setting, the tier or the class changes (no allocation per frame).
 */
function budgetFor(ctx: FrameContext, gate: Rect, dofOn: boolean, tier: QualityTier, floatTargets: boolean, device: DeviceClass): CameraBudget {
  const k = ctx.budgetKey
  const forced = forcedImageScale()
  const forcedDof = forcedDofWorkingScale()
  const deviceCode = device === 'touch' ? 1 : 0
  if (ctx.budget && k[0] === gate.width && k[1] === gate.height && k[2] === (dofOn ? 1 : 0) && k[3] === TIER_CODE[tier] && k[4] === (forced ?? 0) && k[5] === (forcedDof ?? 0) && k[6] === deviceCode) return ctx.budget
  k[0] = gate.width
  k[1] = gate.height
  k[2] = dofOn ? 1 : 0
  k[3] = TIER_CODE[tier]
  k[4] = forced ?? 0
  k[5] = forcedDof ?? 0
  k[6] = deviceCode
  const maxSamples = ctx.view.format.kind === 'half-float' ? ctx.view.format.samples : 0
  const half = tierSettings(tier).dof.halfResolution
  const { imageBudgetBytes, dofBudgetBytes } = cameraBudgets(tier, device)
  let b = cameraViewBudget({ gateWidth: gate.width, gateHeight: gate.height, depthOfField: dofOn, dofHalfResolution: half, maxSamples, floatTargets, imageBudgetBytes, dofBudgetBytes })
  if (forced !== null) {
    // Test only: a forced image scale (the budget's choice for a huge gate, on a small screen).
    const w = Math.max(1, Math.round(gate.width * forced))
    const h = Math.max(1, Math.round(gate.height * forced))
    b = cameraViewBudget({ gateWidth: w, gateHeight: h, depthOfField: dofOn, dofHalfResolution: half, maxSamples, floatTargets, imageBudgetBytes, dofBudgetBytes })
    b = { ...b, scale: forced }
  }
  if (forcedDof !== null && dofOn) {
    // Test only: a forced working scale for depth of field (the budget's choice for a large image).
    b = { ...b, dofScale: forcedDof, dofWidth: Math.max(1, Math.round(b.imageWidth * forcedDof)), dofHeight: Math.max(1, Math.round(b.imageHeight * forcedDof)) }
  }
  ctx.budget = b
  return b
}

/**
 * The camera view: the scene through the active camera, in the camera's look (Lit, real materials, no editor objects), into the offscreen
 * image of scene-linear radiance (no exposure, no tone mapping; its size and MSAA from the memory budget), then presented into the gate
 * rectangle (scaled up when the image is smaller), with depth of field composited when it ran.
 */
function renderCameraView(state: RootState, ctx: FrameContext, cine: THREE.PerspectiveCamera, gate: Rect, bufferHeight: number, ratio: number, editorToneMapping: THREE.ToneMapping): void {
  const { gl, scene } = state
  const node = activeCameraNode()
  const editor = useEditorStore.getState()
  const dofOn = editor.depthOfField && ctx.view.format.kind === 'half-float'
  const budget = budgetFor(ctx, gate, dofOn, editor.qualityTier, gl.extensions.has('EXT_color_buffer_float'), deviceClass())
  // The editor view is drawn after this one, with the viewer's exposure: whatever is changed here is put back before returning.
  const editorExposure = gl.toneMappingExposure
  const image = ctx.view.image(budget.imageWidth, budget.imageHeight, budget.samples)
  viewStats.imageAllocations = ctx.view.allocations
  viewStats.cameraImageWidth = image ? image.width : 0
  viewStats.cameraImageHeight = image ? image.height : 0
  viewStats.imageScale = image ? image.width / gate.width : 0
  viewStats.imageSamples = image ? image.samples : 0
  viewStats.estimatedImageBytes = image ? budget.imageBytes : 0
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
    setDofPending(false)
    return
  }
  if (!node) releaseDepthOfField(ctx)
  const layers = node ? depthOfField(gl, ctx, image, node, cine, dofOn, budget, state.invalidate) : null
  ctx.presented.image = image
  ctx.presented.layers = layers
  setRect(gl, gate, bufferHeight, ratio)
  ctx.view.present(gl, image.texture, activeCameraExposure(), layers, falseColourShown(ctx))
  // Presented with depth of field, or without it because it is skipped or off: nothing pending. Deferred: pending (set when deferred).
  if (layers || viewStats.dofSkipReason !== 'first-frame') setDofPending(false)
}

/**
 * Calls `f` once the browser has painted the next frame: the follow-up frame that runs depth of field holds the main thread (for seconds on
 * a software renderer, compiling), so the page shows "Rendering depth of field…" before it starts rather than after it ends.
 */
function afterNextPaint(f: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(f, 0))
  else setTimeout(f, 0)
}

/** Tells the editor store whether depth of field is needed but not yet presented (only when that changes). */
function setDofPending(pending: boolean): void {
  if (useEditorStore.getState().dofPending !== pending) useEditorStore.setState({ dofPending: pending })
}

/**
 * Depth of field between the scene render and the presentation: returns the layers the present pass composites, or null when depth of
 * field is off, unavailable, or could not change any pixel by a whole pixel, in which case no pass runs. Its targets are freed when it is
 * off, and when it has been skipped for DOF_RELEASE_DELAY_MS.
 */
function depthOfField(gl: THREE.WebGLRenderer, ctx: FrameContext, image: THREE.WebGLRenderTarget, node: CameraNode, cine: THREE.PerspectiveCamera, on: boolean, budget: CameraBudget, requestFrame: () => void): DofLayers | null {
  const input = ctx.planInput
  const lens = input.lens
  lens.focalLength = node.focalLength
  lens.fNumber = node.fNumber
  lens.focusDistance = node.focusDistance
  lens.sensorWidth = node.sensorWidth
  input.enabled = on
  input.nearestM = ctx.nearestM
  input.imageWidthPx = image.width
  const quality = dofQuality(useEditorStore.getState().qualityTier)
  input.maxFraction = quality.maxBlurFraction
  const plan = planDepthOfField(input, ctx.plan)
  viewStats.dofNearestM = ctx.nearestM
  viewStats.dofLargestPx = plan.largestPx
  viewStats.dofMaxDiameterPx = plan.maxDiameterPx
  if (!plan.run) {
    if (plan.reason === 'off') releaseDepthOfField(ctx)
    else scheduleDepthOfFieldRelease(ctx)
    noteDepthOfField(ctx, null, plan.reason)
    return null
  }
  cancelDepthOfFieldRelease(ctx)
  ctx.dof ??= createDepthOfField(gl)
  if (!ctx.dofStarted || ctx.dofSamples !== quality.samples) {
    // The first frame that would run depth of field compiles its programs (and allocates its targets): it presents the plain image now and
    // asks for exactly one more frame, once the page has painted (with its "Rendering depth of field…"), which runs it, so a camera view
    // appears without waiting for that. A new quality tier's first frame does the same (its gather programs are new).
    ctx.dofStarted = true
    ctx.dofSamples = quality.samples
    viewStats.dofRan = false
    viewStats.dofPassesLastFrame = 0
    viewStats.dofSkipReason = 'first-frame'
    setDofPending(true)
    afterNextPaint(requestFrame)
    return null
  }
  const run = ctx.run
  run.lens = lens
  run.near = cine.near
  run.far = cine.far
  run.maxDiameterPx = plan.maxDiameterPx
  run.largestReachPx = Math.min(plan.largestPx, plan.maxDiameterPx) / 2 + 0.5
  run.workingWidth = Math.min(budget.dofWidth, image.width)
  run.workingHeight = Math.min(budget.dofHeight, image.height)
  run.quality = quality
  const layers = ctx.dof.apply(gl, image, run)
  viewStats.dofWorkingWidth = run.workingWidth
  viewStats.dofWorkingHeight = run.workingHeight
  viewStats.estimatedDofBytes = budget.dofBytes
  noteDepthOfField(ctx, plan.limited, null)
  return layers
}

/** Frees depth of field's targets now. */
function releaseDepthOfField(ctx: FrameContext): void {
  cancelDepthOfFieldRelease(ctx)
  ctx.dof?.release()
  viewStats.dofTargets = 0
  viewStats.estimatedDofBytes = 0
}

/** Frees depth of field's targets once it has stayed skipped for DOF_RELEASE_DELAY_MS (no frame needs to be drawn for it). */
function scheduleDepthOfFieldRelease(ctx: FrameContext): void {
  if (ctx.releaseTimer !== null || !ctx.dof || ctx.dof.targets() === 0) return
  ctx.releaseTimer = setTimeout(() => {
    ctx.releaseTimer = null
    if (!viewStats.dofRan) releaseDepthOfField(ctx)
  }, DOF_RELEASE_DELAY_MS)
}

function cancelDepthOfFieldRelease(ctx: FrameContext): void {
  if (ctx.releaseTimer === null) return
  clearTimeout(ctx.releaseTimer)
  ctx.releaseTimer = null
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
    blurCircleAt: (x: number, y: number) => (viewStats.dofRan && ctx.dof ? ctx.dof.blurCircleAt(x, y) : null),
    probeBlurCircle: (lens: { focalLength: number; fNumber: number; focusDistance: number; sensorWidth: number }, objectM: number, imageWidthPx: number, maxDiameterPx: number) =>
      dof().probeBlurCircle(lens, objectM, imageWidthPx, maxDiameterPx),
    probeHash: (colourHalfBits: number[], depth: number[]) => dof().probeHash(colourHalfBits, depth),
    readImage: (x: number, y: number, width: number, height: number) => {
      const p = ctx.presented
      return p.image ? ctx.view.readLinear(get().gl, p.image, p.layers, x, y, width, height) : null
    },
    readSignal: (x: number, y: number, width: number, height: number) => {
      const p = ctx.presented
      return p.image ? ctx.view.readSignal(get().gl, p.image, p.layers, activeCameraExposure(), x, y, width, height) : null
    },
    displayRow: (texels: readonly (readonly number[])[], exposure: number, output: 'display' | 'false-colour' | 'signal') => ctx.view.probeRow(get().gl, texels, exposure, output),
    bands: (signals: readonly number[]) => ctx.view.probeBands(get().gl, signals),
    forgetDepthOfField: () => ctx.dof?.invalidate(),
    dofAllocation: () => ctx.dof?.allocation() ?? [],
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
      planInput: { enabled: true, available: true, lens: { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }, nearestM: Infinity, imageWidthPx: 1, maxFraction: dofQuality('high').maxBlurFraction },
      run: { lens: { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }, near: 0.05, far: 500, maxDiameterPx: 8, largestReachPx: 4.5, workingWidth: 1, workingHeight: 1, quality: dofQuality('high') },
      presented: { image: null, layers: null },
      budget: null,
      budgetKey: [],
      releaseTimer: null,
      dofStarted: false,
      dofSamples: 0,
      keepCamera: false,
      keptRects: null,
      eye: new THREE.Vector3(),
      planSaved: createSavedPlanLook(),
    }),
    [gl],
  )
  useEffect(() => {
    // Without the linear image there is neither depth of field nor a display pass (so no false colour).
    const direct = ctx.view.format.kind !== 'half-float'
    useEditorStore.setState({ depthOfFieldUnavailable: direct, falseColourUnavailable: direct })
    return () => {
      ctx.view.dispose()
      cancelDepthOfFieldRelease(ctx)
      ctx.dof?.dispose()
      ctx.dof = null
      ctx.presented.image = null
      ctx.presented.layers = null
    }
  }, [ctx])
  // The editor camera's aspect is the editor rectangle's, set here each frame: react-three-fiber must not set it to the canvas's.
  useLayoutEffect(() => takeAspectFromRenderer(camera), [camera])
  // Lights and the Lit ground are on their own layer: the editor view sees them in Lit view only (set here too, not only in a frame, so a
  // metering read right after a view change sees the right lights).
  useLayoutEffect(() => showLitLayer(camera, lit), [camera, lit])
  useEffect(() => {
    setRenderNow((editorOnly) => {
      ctx.keepCamera = editorOnly
      renderViews(get(), ctx)
    })
    setPresentProbe(ctx.view.format.kind === 'half-float' ? (texel, exposure) => ctx.view.probe(get().gl, texel, exposure) : null)
    setCameraImageProbe(ctx.view.format.kind === 'half-float' ? cameraImageProbe(get, ctx) : null)
    return () => {
      setRenderNow(null)
      setPresentProbe(null)
      setCameraImageProbe(null)
      setLiveViews(null)
    }
  }, [get, ctx])
  // A restored context starts empty: three remakes every target, texture and program as it is next used, and depth of field must not take
  // its targets' (now empty) contents for its last run's. The frame that follows (FrameRequester asks for it) recomputes everything.
  useEffect(() => {
    const canvas = gl.domElement
    const restored = () => {
      ctx.dof?.invalidate()
      // Every program is compiled again: the first frame shows the plain image, as at the start.
      ctx.dofStarted = false
      ctx.budget = null
      ctx.rects = null
      // The kept camera image went with the context: the next frame draws the camera view, whatever asked for it.
      markCameraViewDirty()
    }
    canvas.addEventListener('webglcontextrestored', restored)
    return () => canvas.removeEventListener('webglcontextrestored', restored)
  }, [gl, ctx])
  // Before anything else in the frame (the orbit controls update at -1): why it was asked for. Requests made during it count for the next.
  useFrame(() => noteFrameCause(ctx), -2)
  useFrame((state) => renderViews(state, ctx), RENDER_PRIORITY)
  return <ActiveCameraNode />
}
