import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { CameraNode } from '../../core/schema/types'
import { resolveNode } from '../../core/scene/resolve'
import { FALSE_COLOUR_BANDS } from '../../core/optics/falseColour'
import { falseColourLegendSize, gridCameras, viewRects, type Rect, type ViewLayout as ViewLayoutChoice, type ViewRects } from '../../core/view/viewRects'
import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore, type QualityTier } from '../../store/editorStore'
import { cameraViewBudget, sharedCameraBudgets, type CameraBudget } from '../../core/view/cameraBudget'
import { cameraBudgets, type DeviceClass } from '../../core/view/quality'
import { deviceClass } from '../deviceClass'
import { createDepthOfField, planDepthOfField, type DepthOfField, type DofLayers, type DofPlan, type DofPlanInput, type DofRun } from '../effects/dof'
import { nearestContentM } from '../effects/nearestContent'
import { hideCameraHelpersAround } from '../cameraHelpers'
import { markCameraViewDirty, takeFrameCause } from '../frames'
import { dofQuality, tierSettings } from '../quality'
import { liveShotId, useResolvedNode } from '../../store/resolvedNode'
import { activeCameraNode, cameraExposureOf, gridCameraNodes, prepareCineCameraFor, setActiveCameraNode, setGridCameraNodes } from './activeCamera'
import { createCameraView, type CameraView } from './cameraView'
import { cssForDevicePx } from './deviceRect'
import { fitEditorCamera, showLitLayer, takeAspectFromRenderer } from './cineCamera'
import { createSavedLook, enterCameraLook, leaveCameraLook, type SavedLook } from './viewLook'
import { legendRoom } from './legendRoom'
import { createSavedPlanLook, drawPlan, type SavedPlanLook } from '../plan/planLook'
import { notePlanFrame, planCamera } from '../plan/planScene'
import { useGridCameraIds, useViewCameraId } from './viewCamera'
import { liveViews, liveViewsOf, sameCameras, sameRects, setLiveViews } from './viewState'
import { forcedDofWorkingScale, forcedImageScale, setCameraImageProbe, setCameraSlotStats, setPresentProbe, setRenderNow, viewStats, type CameraSlotStats } from './viewStats'
import { cameraGridInsets } from './gridInsets'

/** Runs after every other frame callback (controls, shadow fitting, frame counting) and, being positive, replaces react-three-fiber's own render. */
const RENDER_PRIORITY = 1

/**
 * Keeps the cameras the camera views show, resolved for the active shot, where the render loop reads them: the camera of the single camera
 * view (see `useViewCameraId`), and the cameras of the grid (the stage screen's, in the order they were added).
 */
function ViewCameraNodes() {
  const id = useViewCameraId()
  const resolved = useResolvedNode(id ?? '')
  const node = resolved?.kind === 'camera' ? (resolved as CameraNode) : null
  useLayoutEffect(() => {
    setActiveCameraNode(node)
    return () => setActiveCameraNode(null)
  }, [node])
  const ids = useGridCameraIds()
  const doc = useDocumentStore((s) => s.doc)
  const shot = useEditorStore((s) => s.activeShotId)
  const grid = useMemo(() => {
    const live = liveShotId(doc, shot)
    return ids.map((i) => resolveNode(doc, live, i)).filter((n): n is CameraNode => n.kind === 'camera')
  }, [ids, doc, shot])
  useLayoutEffect(() => {
    setGridCameraNodes(grid)
    return () => setGridCameraNodes([])
  }, [grid])
  return null
}

/**
 * Everything one camera view needs that is made once (the single camera view, or one tile of the camera grid): its image, depth of field,
 * memory budget and what it last presented. Nothing is allocated while drawing.
 */
type CameraSlot = {
  view: CameraView
  /** Depth of field, made the first time it runs. */
  dof: DepthOfField | null
  /** The nearest content in the camera's view this frame (m), measured while the camera look is on; Infinity when not measured. */
  nearestM: number
  /** Depth of field's decision and inputs, reused every frame. */
  plan: DofPlan
  planInput: DofPlanInput
  run: DofRun
  /** What the last frame of this view presented, for the browser tests' reads (one object, updated in place). */
  presented: { image: THREE.WebGLRenderTarget | null; layers: DofLayers | null }
  /** The camera the presented image is of: a frame that shows another camera here draws it again. */
  presentedCameraId: string | null
  /** That camera's node as presented (the tests' reads use its exposure). */
  presentedNode: CameraNode | null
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
  /** Depth of field is needed here but not presented yet (its first frame deferred). */
  pending: boolean
  /** The last frame here had blur circles larger than depth of field draws. */
  limited: boolean
  /** What this view did and holds, for the frame's statistics (summed or taken from the shown views once the frame is drawn). */
  dofRan: boolean
  dofPasses: number
  dofSkipReason: string | null
  imageBytes: number
  dofBytes: number
  imageWidth: number
  imageHeight: number
  imageScale: number
  imageSamples: number
  /** The frame this view belongs to: a release outside a frame (the delayed one) updates the frame's statistics. */
  owner: FrameContext | null
}

/** Everything one frame needs that is made once: nothing is allocated while drawing. */
type FrameContext = {
  /** The camera views: the first is the single camera view (and the grid's first tile); more are made for the grid's other tiles. */
  slots: CameraSlot[]
  saved: SavedLook
  clearColour: THREE.Color
  /** The inputs the rectangles were last computed from, so they are recomputed (and published) only when one changes. */
  key: number[]
  rects: ViewRects | null
  /** How many camera views the last frame showed (their slots are the first ones). */
  used: number
  /** The cameras the grid's tiles show this frame (reused). */
  tileNodes: CameraNode[]
  tileIds: string[]
  shadowPasses: number
  sceneRenders: number
  /** Whether this frame may present the kept camera images (taken at the frame's start: asked for by editor-only sources alone). */
  keepCamera: boolean
  /** The rectangles the kept camera images were drawn for: a frame with other rectangles draws them again. */
  keptRects: ViewRects | null
  /** The editor camera's world position this frame (reused). */
  eye: THREE.Vector3
  /** What the plan's look changed on the scene, to put back (reused). */
  planSaved: SavedPlanLook
}

function createSlot(gl: THREE.WebGLRenderer): CameraSlot {
  return {
    view: createCameraView(gl),
    dof: null,
    nearestM: Infinity,
    plan: { run: false, reason: null, largestPx: 0, maxDiameterPx: 0, limited: false },
    planInput: { enabled: true, available: true, lens: { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }, nearestM: Infinity, imageWidthPx: 1, maxFraction: dofQuality('high').maxBlurFraction },
    run: { lens: { focalLength: 50, fNumber: 2.8, focusDistance: 3, sensorWidth: 36 }, near: 0.05, far: 500, maxDiameterPx: 8, largestReachPx: 4.5, workingWidth: 1, workingHeight: 1, quality: dofQuality('high') },
    presented: { image: null, layers: null },
    presentedCameraId: null,
    presentedNode: null,
    budget: null,
    budgetKey: [],
    releaseTimer: null,
    dofStarted: false,
    dofSamples: 0,
    pending: false,
    limited: false,
    dofRan: false,
    dofPasses: 0,
    dofSkipReason: null,
    imageBytes: 0,
    dofBytes: 0,
    imageWidth: 0,
    imageHeight: 0,
    imageScale: 0,
    imageSamples: 0,
    owner: null,
  }
}

function disposeSlot(slot: CameraSlot): void {
  slot.view.dispose()
  cancelDepthOfFieldRelease(slot)
  slot.dof?.dispose()
  slot.dof = null
  slot.presented.image = null
  slot.presented.layers = null
  slot.presentedCameraId = null
  slot.presentedNode = null
}

const BLACK = new THREE.Color(0x000000)

/** The false-colour legend's room before the legend has measured its content (from the core table's length). */
const LEGEND_FALLBACK = falseColourLegendSize(FALSE_COLOUR_BANDS.length)

/** Whether the camera views show false colour this frame: asked for, a camera view shown, and a display pass to do it (not 'direct'). */
function falseColourShown(ctx: FrameContext): boolean {
  const e = useEditorStore.getState()
  return e.falseColour && e.viewLayout !== 'editor' && ctx.slots[0]!.view.format.kind === 'half-float'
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
 * shorter (stacked split, the inset): scale their pan speed so the scene under the finger follows the finger. Rotation is per pixel and unaffected.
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

/**
 * The grid's cameras this frame (into `ctx.tileNodes`): every camera, when the layout shows a grid for that many (2 to 4; a scene with more,
 * from an older or imported file, shows the single view); returns how many tiles there are (0: no grid).
 */
function takeGridCameras(ctx: FrameContext, layout: ViewLayoutChoice, swapped: boolean): number {
  const nodes = gridCameras(gridCameraNodes(), layout, swapped) ?? NO_NODES
  const n = nodes.length
  ctx.tileNodes.length = n
  ctx.tileIds.length = n
  for (let i = 0; i < n; i++) {
    ctx.tileNodes[i] = nodes[i]!
    ctx.tileIds[i] = nodes[i]!.id
  }
  return n
}

function updateRects(state: RootState, ctx: FrameContext, node: CameraNode | null): ViewRects {
  const { gl, size } = state
  const e = useEditorStore.getState()
  const layout = e.viewLayout
  const swapped = e.insetSwapped
  const ratio = gl.getPixelRatio()
  const bufferWidth = gl.domElement.width
  const bufferHeight = gl.domElement.height
  const aspect = node ? node.sensorWidth / node.sensorHeight : -1
  const layoutCode = layout === 'editor' ? 0 : layout === 'camera' ? 1 : layout === 'split' ? 2 : 3
  // The legend takes room beside or under the gate (never over it) while false colour is shown.
  const legend = falseColourShown(ctx) ? 1 : 0
  // The room only matters while the legend is shown: while it is off a re-measure must not make new rectangles (or a camera redraw).
  // While it is off the room still gives the width its strip would have (`stripWidth`), so it is measured there before it is shown: a
  // re-measure then only recomputes rectangles in a frame that is drawn anyway (it asks for none while false colour is off).
  const room = legendRoom() ?? LEGEND_FALLBACK
  // The camera grid (the stage screen, 2 to 4 cameras, the camera view on its own or large in the inset): each tile's camera aspect.
  const count = takeGridCameras(ctx, layout, swapped)
  const grid = count > 0
  // The visible scene area the grid fits in (the stage screen's top bar and open drawer, ruling R6-3), and one camera's picture and legend
  // while false colour is shown (legend-clear design).
  const insets = cameraGridInsets()
  const k = ctx.key
  let same =
    ctx.rects !== null &&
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
    k[10] === room.side.height &&
    k[11] === (swapped ? 1 : 0) &&
    k[12] === (grid ? count : 0) &&
    k[13] === (insets?.top ?? -1) &&
    k[14] === (insets?.right ?? -1) &&
    k[15] === (insets?.bottom ?? -1) &&
    k[16] === (insets?.left ?? -1) &&
    k[17] === (insets?.controls ?? -1)
  for (let i = 0; same && grid && i < count; i++) same = k[18 + i] === ctx.tileNodes[i]!.sensorWidth / ctx.tileNodes[i]!.sensorHeight
  const live = liveViews()
  const cameraId = node ? node.id : null
  const tileIds = grid ? ctx.tileIds : NO_IDS
  if (same) {
    // The same rectangles, but perhaps other cameras in them: the overlays follow the cameras shown.
    if (live && !sameCameras(live, cameraId, tileIds)) setLiveViews(liveViewsOf(ctx.rects!, ratio, cameraId, tileIds.slice()))
    return ctx.rects!
  }
  k.length = 18
  k[0] = layoutCode
  k[1] = size.width
  k[2] = size.height
  k[3] = ratio
  k[4] = bufferWidth
  k[5] = bufferHeight
  k[6] = aspect
  k[7] = legend
  k[8] = room.strip
  k[9] = room.side.width
  k[10] = room.side.height
  k[11] = swapped ? 1 : 0
  k[12] = grid ? count : 0
  k[13] = insets?.top ?? -1
  k[14] = insets?.right ?? -1
  k[15] = insets?.bottom ?? -1
  k[16] = insets?.left ?? -1
  k[17] = insets?.controls ?? -1
  const tileAspects = grid ? ctx.tileNodes.map((t) => t.sensorWidth / t.sensorHeight) : null
  if (tileAspects) tileAspects.forEach((a, i) => (k[18 + i] = a))
  const rects = viewRects({ layout, swapped, cssWidth: size.width, cssHeight: size.height, pixelRatio: ratio, bufferWidth, bufferHeight, sensorAspect: node ? aspect : null, legend: legend ? room : null, legendRoom: room, tileAspects, gridInsets: insets })
  // The same views drawn in the same places (only the legend's would-be strip width, say, changed): the rectangles keep their identity, so a
  // camera view kept for them is still kept (a re-measure while false colour is off redraws nothing).
  const old = ctx.rects
  if (old !== null && sameRects(old, { ...rects, stripWidth: old.stripWidth ?? null })) {
    old.stripWidth = rects.stripWidth ?? null
    // The live views hold `old` itself: compare the strip width they publish, not the (now updated) rectangles.
    const strip = old.stripWidth !== null ? old.stripWidth / ratio : null
    if (!live || live.pixelRatio !== ratio || (live.css.stripWidth ?? null) !== strip || !sameCameras(live, cameraId, tileIds)) setLiveViews(liveViewsOf(old, ratio, cameraId, tileIds.slice()))
    return old
  }
  ctx.rects = rects
  if (!live || live.pixelRatio !== ratio || !sameRects(live.device, rects) || !sameCameras(live, cameraId, tileIds)) setLiveViews(liveViewsOf(rects, ratio, cameraId, tileIds.slice()))
  return rects
}

const NO_IDS: string[] = []
const NO_NODES: readonly CameraNode[] = []

/**
 * The camera view's slot `i`, made the first time a frame needs it (the grid's tiles beyond the first). A slot not shown is released (its
 * image and depth of field's targets freed at the start of every frame) but kept: what it keeps is its two display materials and a few small
 * objects, no GPU memory to speak of, and the grid will likely be shown again. All are disposed when the canvas goes.
 */
function slotAt(gl: THREE.WebGLRenderer, ctx: FrameContext, i: number): CameraSlot {
  while (ctx.slots.length <= i) {
    const slot = createSlot(gl)
    slot.owner = ctx
    ctx.slots.push(slot)
  }
  return ctx.slots[i]!
}

/**
 * Draws one camera view: the bars are cleared by the caller; the image of `node` into `gate` (or its kept image when `keep`). Returns
 * whether the scene was rendered for it.
 */
function drawCameraView(state: RootState, ctx: FrameContext, slot: CameraSlot, node: CameraNode | null, gate: Rect | null, keep: boolean, bufferHeight: number, ratio: number, toneMapping: THREE.ToneMapping): boolean {
  const { gl } = state
  if (keep && gate && node && slot.presented.image !== null && slot.presentedCameraId === node.id) {
    // Nothing the camera sees changed: its kept image (and depth of field's layers) presented again, no scene render, no pass.
    setRect(gl, gate, bufferHeight, ratio)
    slot.dofPasses = 0
    // The same camera with perhaps other exposure settings (an exposure-only change keeps the image): the reads follow what is presented.
    slot.presentedNode = node
    slot.view.present(gl, slot.presented.image.texture, cameraExposureOf(node), slot.presented.layers, falseColourShown(ctx))
    return false
  }
  const cine = nonEmpty(gate) && node ? prepareCineCameraFor(node) : null
  if (cine && gate && node) {
    renderCameraView(state, ctx, slot, node, cine, gate, bufferHeight, ratio, toneMapping)
    return true
  }
  // Nothing drawn (no camera object to draw with yet): the bars alone. What was presented before is another picture, which a later
  // editor-only frame must not present again, nor the tests' reads take for this one.
  forgetPresented(slot)
  cancelPendingDof(slot)
  return false
}

/**
 * Draws one frame: the editor view into its rectangle, and the camera view into its own (black bars, the image in the sensor gate), or a
 * grid of every camera, each in its tile. In the inset layout the small view is drawn last, over the large one. Scene renders: one per
 * camera view and one for the editor (metering is done outside frames). The renderer's state is put back as it was found.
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
  // Kept only when this frame was asked for by editor-only sources alone (taken at its start), the camera views were drawn before for the
  // same rectangles, and each one's image is still there, of the same camera. Anything else draws them again: the default is to draw.
  const keep = ctx.keepCamera && ctx.keptRects === rects
  ctx.keepCamera = false
  let cameraRenders = 0
  let drewPlan = false
  const tiles = rects.tiles ?? null
  // The camera views shown this frame (the grid's tiles, or the single view when it has a gate to draw in).
  const used = !nonEmpty(rects.camera) ? 0 : tiles ? tiles.length : nonEmpty(rects.gate) ? 1 : 0
  ctx.used = used

  const drawCamera = () => {
    if (!nonEmpty(rects.camera)) return
    gl.setRenderTarget(null)
    setRect(gl, rects.camera, bufferHeight, ratio)
    gl.setClearColor(BLACK, 1)
    gl.clear() // the bars
    if (tiles) {
      for (let i = 0; i < tiles.length; i++) {
        if (drawCameraView(state, ctx, slotAt(gl, ctx, i), ctx.tileNodes[i] ?? null, tiles[i]!.gate, keep, bufferHeight, ratio, toneMapping)) cameraRenders++
      }
    } else if (drawCameraView(state, ctx, ctx.slots[0]!, node, nonEmpty(rects.gate) ? rects.gate : null, keep, bufferHeight, ratio, toneMapping)) cameraRenders++
    ctx.keptRects = rects
  }
  const drawEditor = () => {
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
  }

  // Each rectangle is cleared explicitly; three.js would otherwise clear the whole canvas before every render.
  gl.autoClear = false
  gl.setScissorTest(true)
  try {
    // Camera views not shown: their images and depth of field hold no memory.
    for (let i = used; i < ctx.slots.length; i++) releaseCameraView(ctx.slots[i]!)
    // The camera view first, so its passes run before the editor view is drawn (and a frame never ends on a bare clear); in the inset with
    // the camera view small, the editor (large) first and the camera view over it.
    if (rects.inset === 'camera') {
      drawEditor()
      drawCamera()
    } else {
      drawCamera()
      drawEditor()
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
  // What the camera views report for the controls' status: pending or limited when any shown one is.
  let pending = false
  let limited = false
  for (let i = 0; i < used; i++) {
    pending ||= ctx.slots[i]!.pending
    limited ||= ctx.slots[i]!.limited
  }
  setDofPending(pending)
  if (used > 0 && useEditorStore.getState().blurLimited !== limited) useEditorStore.setState({ blurLimited: limited })
  publishCameraStats(ctx)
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

/** Forgets what a camera view last presented: no later frame presents it again (its targets are kept for reuse). */
function forgetPresented(slot: CameraSlot): void {
  slot.presented.image = null
  slot.presented.layers = null
  slot.presentedCameraId = null
}

/**
 * Depth of field's deferred first frame will not run for this view (it is gone, or has nothing to draw with): not pending, so "Rendering
 * depth of field…" does not stay up; and since its programs were never compiled, its next first frame is deferred again.
 */
function cancelPendingDof(slot: CameraSlot): void {
  if (!slot.pending) return
  slot.dofStarted = false
  slot.pending = false
}

/** Frees a camera view's image and depth of field (nothing shows them); depth of field is no longer pending there. */
function releaseCameraView(slot: CameraSlot): void {
  releaseDepthOfField(slot)
  slot.view.release()
  forgetPresented(slot)
  cancelPendingDof(slot)
  slot.limited = false
  slot.dofRan = false
  slot.dofPasses = 0
  slot.imageBytes = 0
  slot.imageWidth = 0
  slot.imageHeight = 0
}

/**
 * The frame's camera-view statistics from the views shown (`ctx.used`, after drawing): memory summed over them (the image's and depth of
 * field's estimated bytes, depth of field's targets), whether depth of field ran in any and its passes in all; the image's size and depth of
 * field's reason from the first view (the single view, or the grid's first tile: the one the tests' reads use).
 */
function publishCameraStats(ctx: FrameContext): void {
  publishCameraMemory(ctx)
  let ran = false
  let passes = 0
  for (let i = 0; i < ctx.used; i++) {
    const s = ctx.slots[i]!
    ran ||= s.dofRan
    passes += s.dofPasses
  }
  viewStats.dofRan = ran
  viewStats.dofPassesLastFrame = passes
  const first = ctx.slots[0]!
  const shown = ctx.used > 0
  viewStats.cameraImageWidth = shown ? first.imageWidth : 0
  viewStats.cameraImageHeight = shown ? first.imageHeight : 0
  if (shown) {
    viewStats.imageScale = first.imageScale
    viewStats.imageSamples = first.imageSamples
    viewStats.dofSkipReason = first.dofSkipReason
  }
}

/** The memory the shown camera views hold, summed (also after a release outside a frame). */
function publishCameraMemory(ctx: FrameContext): void {
  let imageBytes = 0
  let dofBytes = 0
  let targets = 0
  for (const s of ctx.slots) {
    imageBytes += s.imageBytes
    dofBytes += s.dofBytes
    targets += s.dof ? s.dof.targets() : 0
  }
  viewStats.estimatedImageBytes = imageBytes
  viewStats.estimatedDofBytes = dofBytes
  viewStats.dofTargets = targets
}

/** How long depth of field may stay skipped (blur under a pixel) before its targets are freed: a focus pull across the threshold keeps them. */
export const DOF_RELEASE_DELAY_MS = 2000

const TIER_CODE: Record<QualityTier, number> = { high: 0, medium: 1, low: 2 }

/**
 * The image's and depth of field's sizes for a gate, within the budgets of the quality tier on this device class (a touch device never
 * goes beyond Medium's): recomputed only when the gate, the setting, the tier or the class changes (no allocation per frame).
 */
function budgetFor(slot: CameraSlot, gate: Rect, dofOn: boolean, tier: QualityTier, floatTargets: boolean, device: DeviceClass, views: number): CameraBudget {
  const k = slot.budgetKey
  const forced = forcedImageScale()
  const forcedDof = forcedDofWorkingScale()
  const deviceCode = device === 'touch' ? 1 : 0
  if (slot.budget && k[0] === gate.width && k[1] === gate.height && k[2] === (dofOn ? 1 : 0) && k[3] === TIER_CODE[tier] && k[4] === (forced ?? 0) && k[5] === (forcedDof ?? 0) && k[6] === deviceCode && k[7] === views) return slot.budget
  k[0] = gate.width
  k[1] = gate.height
  k[2] = dofOn ? 1 : 0
  k[3] = TIER_CODE[tier]
  k[4] = forced ?? 0
  k[5] = forcedDof ?? 0
  k[6] = deviceCode
  k[7] = views
  const maxSamples = slot.view.format.kind === 'half-float' ? slot.view.format.samples : 0
  const half = tierSettings(tier).dof.halfResolution
  // The views shown at once (the camera grid's tiles) share one view's budgets: together they never hold more (review I1).
  const { imageBudgetBytes, dofBudgetBytes } = sharedCameraBudgets(cameraBudgets(tier, device), views)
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
  slot.budget = b
  return b
}

/**
 * A camera view: the scene through `node`, in the camera's look (Lit, real materials, no editor objects), into the offscreen image of
 * scene-linear radiance (no exposure, no tone mapping; its size and MSAA from the memory budget), then presented into the gate rectangle
 * (scaled up when the image is smaller), with depth of field composited when it ran.
 */
function renderCameraView(state: RootState, ctx: FrameContext, slot: CameraSlot, node: CameraNode, cine: THREE.PerspectiveCamera, gate: Rect, bufferHeight: number, ratio: number, editorToneMapping: THREE.ToneMapping): void {
  const { gl, scene } = state
  const editor = useEditorStore.getState()
  const dofOn = editor.depthOfField && slot.view.format.kind === 'half-float'
  const budget = budgetFor(slot, gate, dofOn, editor.qualityTier, gl.extensions.has('EXT_color_buffer_float'), deviceClass(), Math.max(1, ctx.used))
  // The editor view may be drawn after this one, with the viewer's exposure: whatever is changed here is put back before returning.
  const editorExposure = gl.toneMappingExposure
  const image = slot.view.image(budget.imageWidth, budget.imageHeight, budget.samples)
  let allocations = 0
  for (const s of ctx.slots) allocations += s.view.allocations
  viewStats.imageAllocations = allocations
  slot.imageWidth = image ? image.width : 0
  slot.imageHeight = image ? image.height : 0
  slot.imageScale = image ? image.width / gate.width : 0
  slot.imageSamples = image ? image.samples : 0
  slot.imageBytes = image ? budget.imageBytes : 0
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
      slot.nearestM = dofOn ? nearestContentM(scene, cine, node.sensorWidth, node.sensorHeight, node.focalLength) : Infinity
    } else {
      // No half-float target here: drawn straight into the gate, exposed and tone-mapped by the renderer as the editor view is.
      setRect(gl, gate, bufferHeight, ratio)
      gl.toneMapping = editorToneMapping
      gl.toneMappingExposure = cameraExposureOf(node)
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
    noteDepthOfField(slot, null, 'unavailable')
    slot.pending = false
    return
  }
  const layers = depthOfField(gl, slot, image, node, cine, dofOn, budget, state.invalidate)
  slot.presented.image = image
  slot.presented.layers = layers
  slot.presentedCameraId = node.id
  slot.presentedNode = node
  setRect(gl, gate, bufferHeight, ratio)
  slot.view.present(gl, image.texture, cameraExposureOf(node), layers, falseColourShown(ctx))
  // Presented with depth of field, or without it because it is skipped or off: nothing pending. Deferred: pending (set when deferred).
  if (layers || slot.dofSkipReason !== 'first-frame') slot.pending = false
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
function depthOfField(gl: THREE.WebGLRenderer, slot: CameraSlot, image: THREE.WebGLRenderTarget, node: CameraNode, cine: THREE.PerspectiveCamera, on: boolean, budget: CameraBudget, requestFrame: () => void): DofLayers | null {
  const input = slot.planInput
  const lens = input.lens
  lens.focalLength = node.focalLength
  lens.fNumber = node.fNumber
  lens.focusDistance = node.focusDistance
  lens.sensorWidth = node.sensorWidth
  input.enabled = on
  input.nearestM = slot.nearestM
  input.imageWidthPx = image.width
  const quality = dofQuality(useEditorStore.getState().qualityTier)
  input.maxFraction = quality.maxBlurFraction
  const plan = planDepthOfField(input, slot.plan)
  viewStats.dofNearestM = slot.nearestM
  viewStats.dofLargestPx = plan.largestPx
  viewStats.dofMaxDiameterPx = plan.maxDiameterPx
  if (!plan.run) {
    if (plan.reason === 'off') releaseDepthOfField(slot)
    else scheduleDepthOfFieldRelease(slot)
    noteDepthOfField(slot, null, plan.reason)
    return null
  }
  cancelDepthOfFieldRelease(slot)
  slot.dof ??= createDepthOfField(gl)
  if (!slot.dofStarted || slot.dofSamples !== quality.samples) {
    // The first frame that would run depth of field compiles its programs (and allocates its targets): it presents the plain image now and
    // asks for exactly one more frame, once the page has painted (with its "Rendering depth of field…"), which runs it, so a camera view
    // appears without waiting for that. A new quality tier's first frame does the same (its gather programs are new).
    slot.dofStarted = true
    slot.dofSamples = quality.samples
    slot.dofRan = false
    slot.dofPasses = 0
    slot.dofSkipReason = 'first-frame'
    slot.pending = true
    afterNextPaint(requestFrame)
    return null
  }
  const run = slot.run
  run.lens = lens
  run.near = cine.near
  run.far = cine.far
  run.maxDiameterPx = plan.maxDiameterPx
  run.largestReachPx = Math.min(plan.largestPx, plan.maxDiameterPx) / 2 + 0.5
  run.workingWidth = Math.min(budget.dofWidth, image.width)
  run.workingHeight = Math.min(budget.dofHeight, image.height)
  run.quality = quality
  const layers = slot.dof.apply(gl, image, run)
  viewStats.dofWorkingWidth = run.workingWidth
  viewStats.dofWorkingHeight = run.workingHeight
  slot.dofBytes = budget.dofBytes
  noteDepthOfField(slot, plan.limited, null)
  return layers
}

/** Frees depth of field's targets now. */
function releaseDepthOfField(slot: CameraSlot): void {
  cancelDepthOfFieldRelease(slot)
  slot.dof?.release()
  slot.dofBytes = 0
  if (slot.owner) publishCameraMemory(slot.owner)
}

/** Frees depth of field's targets once it has stayed skipped for DOF_RELEASE_DELAY_MS (no frame needs to be drawn for it). */
function scheduleDepthOfFieldRelease(slot: CameraSlot): void {
  if (slot.releaseTimer !== null || !slot.dof || slot.dof.targets() === 0) return
  slot.releaseTimer = setTimeout(() => {
    slot.releaseTimer = null
    // This view's own flag: another view (a grid tile) running depth of field does not keep these targets (review I3).
    if (!slot.dofRan) releaseDepthOfField(slot)
  }, DOF_RELEASE_DELAY_MS)
}

function cancelDepthOfFieldRelease(slot: CameraSlot): void {
  if (slot.releaseTimer === null) return
  clearTimeout(slot.releaseTimer)
  slot.releaseTimer = null
}

/** Records what depth of field did this frame in a view ("Blur limited" is told to the editor store once the frame is drawn). */
function noteDepthOfField(slot: CameraSlot, limited: boolean | null, reason: string | null): void {
  const ran = limited !== null
  slot.dofRan = ran
  slot.dofPasses = ran && slot.dof ? slot.dof.passes : 0
  slot.dofSkipReason = reason
  viewStats.blurLimited = limited === true
  slot.limited = limited === true
}

/** The browser tests' reads of the (first) camera view's image and blur circles (outside frames; they read pixels back). */
function cameraImageProbe(get: () => RootState, slot: CameraSlot) {
  const dof = () => (slot.dof ??= createDepthOfField(get().gl))
  // This view's own camera, as presented (in a grid, the first tile's camera).
  const exposure = () => (slot.presentedNode ? cameraExposureOf(slot.presentedNode) : 1)
  return {
    blurCircleAt: (x: number, y: number) => (slot.dofRan && slot.dof ? slot.dof.blurCircleAt(x, y) : null),
    probeBlurCircle: (lens: { focalLength: number; fNumber: number; focusDistance: number; sensorWidth: number }, objectM: number, imageWidthPx: number, maxDiameterPx: number) =>
      dof().probeBlurCircle(lens, objectM, imageWidthPx, maxDiameterPx),
    probeHash: (colourHalfBits: number[], depth: number[]) => dof().probeHash(colourHalfBits, depth),
    readImage: (x: number, y: number, width: number, height: number) => {
      const p = slot.presented
      return p.image ? slot.view.readLinear(get().gl, p.image, p.layers, x, y, width, height) : null
    },
    exposure,
    readSignal: (x: number, y: number, width: number, height: number) => {
      const p = slot.presented
      return p.image ? slot.view.readSignal(get().gl, p.image, p.layers, exposure(), x, y, width, height) : null
    },
    displayRow: (texels: readonly (readonly number[])[], exposure: number, output: 'display' | 'false-colour' | 'signal') => slot.view.probeRow(get().gl, texels, exposure, output),
    bands: (signals: readonly number[]) => slot.view.probeBands(get().gl, signals),
    forgetDepthOfField: () => slot.dof?.invalidate(),
    dofAllocation: () => slot.dof?.allocation() ?? [],
  }
}

/**
 * Owns the frame: draws the editor view, the camera view (or the camera grid), or both, on the one canvas, according to the editor's
 * `viewLayout`, and keeps the rectangles it drew in published for pointer input, overlays and tests. Mounted once inside the canvas.
 */
export function ViewLayout() {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const get = useThree((s) => s.get)
  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const ctx = useMemo<FrameContext>(
    () => {
      const first = createSlot(gl)
      const made: FrameContext = {
      slots: [first],
      saved: createSavedLook(),
      clearColour: new THREE.Color(),
      key: [],
      rects: null,
      tileNodes: [],
      tileIds: [],
      shadowPasses: 0,
      sceneRenders: 0,
      keepCamera: false,
      keptRects: null,
      eye: new THREE.Vector3(),
      planSaved: createSavedPlanLook(),
      used: 0,
      }
      first.owner = made
      return made
    },
    [gl],
  )
  useEffect(() => {
    // Without the linear image there is neither depth of field nor a display pass (so no false colour).
    const direct = ctx.slots[0]!.view.format.kind !== 'half-float'
    useEditorStore.setState({ depthOfFieldUnavailable: direct, falseColourUnavailable: direct })
    // Disposed views free their GPU resources and stay usable (three remakes them on next use), as a StrictMode remount needs.
    return () => {
      for (const slot of ctx.slots) disposeSlot(slot)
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
    const first = ctx.slots[0]!
    setPresentProbe(first.view.format.kind === 'half-float' ? (texel, exposure) => first.view.probe(get().gl, texel, exposure) : null)
    setCameraImageProbe(first.view.format.kind === 'half-float' ? cameraImageProbe(get, first) : null)
    // Each shown view's statistics, for the tests (read outside frames).
    setCameraSlotStats(() =>
      ctx.slots.slice(0, ctx.used).map(
        (s): CameraSlotStats => ({ cameraId: s.presentedCameraId, dofRan: s.dofRan, dofTargets: s.dof ? s.dof.targets() : 0, imageBytes: s.imageBytes, dofBytes: s.dofBytes, imageWidth: s.imageWidth, imageHeight: s.imageHeight, samples: s.imageSamples }),
      ),
    )
    return () => {
      setRenderNow(null)
      setPresentProbe(null)
      setCameraImageProbe(null)
      setCameraSlotStats(null)
      setLiveViews(null)
    }
  }, [get, ctx])
  // A restored context starts empty: three remakes every target, texture and program as it is next used, and depth of field must not take
  // its targets' (now empty) contents for its last run's. The frame that follows (FrameRequester asks for it) recomputes everything.
  useEffect(() => {
    const canvas = gl.domElement
    const restored = () => {
      for (const slot of ctx.slots) {
        slot.dof?.invalidate()
        // Every program is compiled again: the first frame shows the plain image, as at the start.
        slot.dofStarted = false
        slot.budget = null
      }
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
  return <ViewCameraNodes />
}
