import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useAssetCache } from './assets/AssetCacheProvider'
import { requestFrame } from './frames'
import { createMeter, EDITOR_ONLY, floatTargetsSupported, meterAverageLuminance, type Meter } from './metering'
import { getCameraPose, type CameraPose } from './cameraPose'
import { lastHold, type HoldEvent } from './hold'
import { CAMERA_OUTLINE } from './cameraHelpers'
import { getObject } from './objectRegistry'
import { shadowFitCount } from './ShadowFitter'
import { lastBounceSources } from './BounceLights'
import { gatherBounceInput } from './bounceInput'
import { areaIlluminanceAt, emitterOf } from '../core/light/emitter'
import { gelOutputFactor } from '../core/light/gels'
import { meterLux } from '../core/light/meter'
import { hasTarget } from '../core/scene/edit'
import { activeCameraNode, gridCameraNodes, prepareCineCamera, prepareCineCameraFor } from './views/activeCamera'
import { createSavedLook, enterCameraLook, leaveCameraLook } from './views/viewLook'
import { liveViews } from './views/viewState'
import { cameraImage, probePresent, renderFrameNow, setForcedDofScale, setForcedImageScale, viewStats } from './views/viewStats'
import { luminanceOf } from '../core/light/luminance'
import { transformOf } from '../core/scene/walls'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore, type QualityTier } from '../store/editorStore'
import { cameraPipeline } from './views/cameraView'
import { lastQualityTestRun, runQualityTest } from './qualitySettings'
import { deviceClass } from './deviceClass'
import { planToScreen, type PlanView } from '../core/view/plan'
import { planRect, planShown } from './plan/planScene'

type Point = { x: number; y: number }
type PageRect = { x: number; y: number; width: number; height: number }

/** The transform gizmo's pick meshes, as three-stdlib builds them: one group per mode, one mesh per handle name. */
type GizmoLike = THREE.Object3D & { isTransformControlsGizmo: true; mode: string; picker: Record<string, THREE.Object3D>; gizmo: Record<string, THREE.Object3D> }

function findGizmo(scene: THREE.Scene): GizmoLike | undefined {
  let found: GizmoLike | undefined
  scene.traverse((o) => {
    if ((o as Partial<GizmoLike>).isTransformControlsGizmo) found = o as GizmoLike
  })
  return found
}

/**
 * Test-only: with `?e2e` in the URL, exposes where a node's origin is on the page, and where a gizmo
 * handle can be grabbed, so browser tests can aim real pointer drags. Exposes nothing without the parameter.
 */
export function E2EHook() {
  const camera = useThree((s) => s.camera)
  const canvas = useThree((s) => s.gl.domElement)
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  const get = useThree((s) => s.get)
  const cache = useAssetCache()
  const frames = useRef(0)
  useFrame(() => {
    frames.current++
  })
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('e2e')) return
    // A view's rectangle on the page. The editor view is the whole canvas until the first frame has measured the views.
    const pageRect = (which: 'editor' | 'gate' | 'camera'): (PageRect & { left: number; top: number }) | null => {
      const c = canvas.getBoundingClientRect()
      const views = liveViews()
      const r = views ? views.css[which] : which === 'editor' ? { x: 0, y: 0, width: c.width, height: c.height } : null
      return r ? { x: c.left + r.x, y: c.top + r.y, width: r.width, height: r.height, left: c.left + r.x, top: c.top + r.y } : null
    }
    // The editor view's rectangle: where `screenPointOf` and the luminance reads are measured. With no editor view (camera layout), the canvas.
    const rect = () => pageRect('editor') ?? pageRect('camera')!
    // In the plan, where the plan draws the point (straight above it), as `planPointAtWorld` gives it.
    const toScreen = (world: THREE.Vector3): Point => {
      const plan = planShown() ? planRect() : null
      if (plan) return planToScreen(useEditorStore.getState().planView, plan, { x: world.x, z: world.z })
      const v = world.clone().project(camera)
      const r = rect()
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
    }
    // The editor view's size in device pixels, which a full-resolution luminance read renders at.
    const editorPixels = () => {
      const e = liveViews()?.device.editor
      return e && e.width > 0 && e.height > 0 ? e : undefined
    }
    const saved = createSavedLook()
    let meter: Meter | null | undefined
    let loseContext: WEBGL_lose_context | null = null
    const hook = {
      /** The editor view's and the camera view's rectangles (and the sensor gate inside the latter) on the page, in CSS pixels; null for a view the layout does not show. */
      viewRects(): {
        editor: PageRect | null
        camera: PageRect | null
        gate: PageRect | null
        arrangement: string | null
        pixelRatio: number
        inset: 'editor' | 'camera' | null
        cameraId: string | null
        tiles: { cameraId: string; rect: PageRect; gate: PageRect }[] | null
      } {
        const strip = (r: (PageRect & { left: number; top: number }) | null) => (r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null)
        const views = liveViews()
        const c = canvas.getBoundingClientRect()
        const onPage = (r: PageRect) => ({ x: c.left + r.x, y: c.top + r.y, width: r.width, height: r.height })
        return {
          editor: views ? strip(pageRect('editor')) : null,
          camera: strip(pageRect('camera')),
          gate: strip(pageRect('gate')),
          arrangement: views?.arrangement ?? null,
          pixelRatio: gl.getPixelRatio(),
          // The inset layout's small view, the camera the single camera view shows, and the camera grid's tiles (M3 Task 6).
          inset: views?.inset ?? null,
          cameraId: views?.cameraId ?? null,
          tiles: views?.tiles ? views.tiles.map((t) => ({ cameraId: t.cameraId, rect: onPage(t.rect), gate: onPage(t.gate) })) : null,
        }
      },
      /** The canvas's drawing buffer and CSS size: the views are sharp when the buffer is the CSS size times the pixel ratio. */
      canvasBuffer(): { width: number; height: number; cssWidth: number; cssHeight: number; pixelRatio: number } {
        const c = canvas.getBoundingClientRect()
        return { width: canvas.width, height: canvas.height, cssWidth: c.width, cssHeight: c.height, pixelRatio: gl.getPixelRatio() }
      },
      /** Where a world point lands in the camera view, on the page, from the camera the camera view is rendered with; null without a camera view or camera. */
      cameraScreenPointAtWorld(world: { x: number; y: number; z: number }, cameraId?: string): Point | null {
        // With `cameraId`: in that camera's tile of the grid (or the single camera view when it shows that camera).
        const tile = cameraId !== undefined ? liveViews()?.tiles?.find((t) => t.cameraId === cameraId) : undefined
        const node = cameraId === undefined ? null : (gridCameraNodes().find((n) => n.id === cameraId) ?? (activeCameraNode()?.id === cameraId ? activeCameraNode() : null))
        if (cameraId !== undefined && !node) return null
        const c = canvas.getBoundingClientRect()
        const gate = tile ? { left: c.left + tile.gate.x, top: c.top + tile.gate.y, width: tile.gate.width, height: tile.gate.height } : pageRect('gate')
        const cine = node ? prepareCineCameraFor(node) : prepareCineCamera()
        if (!gate || !cine) return null
        const v = new THREE.Vector3(world.x, world.y, world.z).project(cine)
        return { x: gate.left + ((v.x + 1) / 2) * gate.width, y: gate.top + ((1 - v.y) / 2) * gate.height }
      },
      /** The mean linear luminance of the covered part of a view, as Auto meters it (256 px on the long side); null when it cannot be metered. */
      meterAverage(view: 'editor' | 'camera'): number | null {
        return meterAverageLuminance(view)
      },
      /**
       * The camera view's mean linear luminance over the covered part of the gate, before depth of field, rendered at the gate's full resolution
       * (what the 256-px meter samples); null without a camera view or float targets.
       */
      cameraFrameAverage(): number | null {
        const device = liveViews()?.device.gate
        const cine = prepareCineCamera()
        if (!device || !cine) return null
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        scene.updateMatrixWorld()
        enterCameraLook(scene, saved)
        try {
          return meter.capture(scene, cine, device).averageLuminance()
        } finally {
          leaveCameraLook(scene, saved)
        }
      },
      /**
       * The image the camera view last presented (after depth of field when it ran), averaged over the whole gate as the meter averages: its
       * premultiplied luminance summed over the coverage summed (so a frame that is all covered is the plain mean); null without one.
       */
      cameraImageAverage(): { average: number; coverage: number } | null {
        const probe = cameraImage()
        const iw = viewStats.cameraImageWidth
        const ih = viewStats.cameraImageHeight
        if (!probe || iw === 0) return null
        const rgba = probe.readImage(0, 0, iw, ih)
        if (!rgba) return null
        let sum = 0
        let cover = 0
        for (let i = 0; i < rgba.length; i += 4) {
          sum += luminanceOf(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)
          cover += rgba[i + 3]!
        }
        return cover > 0 ? { average: sum / cover, coverage: cover / (iw * ih) } : null
      },
      /** Whether the scene lights are mounted for a camera's Auto reading now (`meterLights`). */
      meterLights(): boolean {
        return useEditorStore.getState().meterLights
      },
      /** The linear scene luminance at a page point inside the camera view's gate, in the camera view's look, at the gate's full resolution. */
      cameraLuminanceAt(p: Point): number | null {
        const gate = pageRect('gate')
        const device = liveViews()?.device.gate
        const cine = prepareCineCamera()
        if (!gate || !device || !cine) return null
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        scene.updateMatrixWorld()
        enterCameraLook(scene, saved)
        try {
          const frame = meter.capture(scene, cine, device)
          return frame.luminanceAt(((p.x - gate.left) / gate.width) * frame.width, ((p.y - gate.top) / gate.height) * frame.height)
        } finally {
          leaveCameraLook(scene, saved)
        }
      },
      /**
       * The camera view's present pass applied to one stored pixel (linear RGBA; 'Infinity' and 'NaN' allowed) at an exposure multiplier:
       * the display RGB (0 to 255). Null without the linear pipeline. Asks for a frame afterwards, which redraws the probed pixel.
       */
      presentPixel(texel: (number | string)[], exposure: number): [number, number, number] | null {
        const values = texel.map((v) => (typeof v === 'number' ? v : Number(v)))
        const out = probePresent(values, exposure)
        requestFrame()
        return out
      },
      /**
       * The depth of field's blur circle (diameter in pixels of the camera view's image, signed: negative in front of the focus) at a page
       * point in the gate, as the last frame's blur-circle pass computed it; null when depth of field did not run. Reads the GPU.
       */
      blurCircleAt(p: Point): number | null {
        const gate = pageRect('gate')
        const probe = cameraImage()
        if (!gate || !probe || viewStats.cameraImageWidth === 0) return null
        return probe.blurCircleAt(((p.x - gate.left) / gate.width) * viewStats.cameraImageWidth, ((p.y - gate.top) / gate.height) * viewStats.cameraImageHeight)
      },
      /** The blur-circle pass's GLSL formula for one object distance (metres; 'Infinity' allowed), for comparing with src/core/optics. */
      blurCircleOfDistance(lens: { focalLength: number; fNumber: number; focusDistance: number; sensorWidth: number }, objectM: number | string, imageWidthPx: number, maxDiameterPx: number): number | null {
        const probe = cameraImage()
        // Drawn into a target of its own: the canvas is untouched, no frame is needed.
        return probe ? probe.probeBlurCircle(lens, Number(objectM), imageWidthPx, maxDiameterPx) : null
      },
      /**
       * The linear luminance (Rec. 709, before exposure) the camera view last presented (after depth of field when it ran), over a page
       * rectangle in the gate, one value per pixel of the camera view's image (the gate's device pixels, unless the image is scaled), rows from
       * the top, with the rectangle's origin in those pixels (from the gate's top left). Premultiplied: an uncovered pixel reads 0, as shown.
       * With 'coverage', the composite's alpha (coverage) instead of luminance.
       */
      cameraImageLuminance(r: PageRect, channel: 'luminance' | 'coverage' = 'luminance'): { x: number; y: number; width: number; height: number; values: number[] } | null {
        const gate = pageRect('gate')
        const probe = cameraImage()
        const iw = viewStats.cameraImageWidth
        const ih = viewStats.cameraImageHeight
        if (!gate || !probe || iw === 0) return null
        const sx = iw / gate.width
        const sy = ih / gate.height
        const x = Math.max(0, Math.floor((r.x - gate.left) * sx))
        const y = Math.max(0, Math.floor((r.y - gate.top) * sy))
        const width = Math.max(1, Math.min(iw - x, Math.round(r.width * sx)))
        const height = Math.max(1, Math.min(ih - y, Math.round(r.height * sy)))
        const rgba = probe.readImage(x, y, width, height) // drawn into a target of its own: the canvas is untouched
        if (!rgba) return null
        const values: number[] = []
        for (let i = 0; i < rgba.length; i += 4) values.push(channel === 'coverage' ? rgba[i + 3]! : luminanceOf(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!))
        return { x, y, width, height, values }
      },
      /**
       * The display pass over a row of stored linear texels (RGBA each; 'Infinity' and 'NaN' allowed) at an exposure multiplier, drawn into a
       * target of its own: display RGBA bytes per texel ('display', or 'false-colour' with false colour on), or per texel the false-colour
       * signal (percent) and clip mark as floats ('signal'). Null without the linear pipeline.
       */
      displayRow(texels: (number | string)[][], exposure: number, output: 'display' | 'false-colour' | 'signal'): number[] | null {
        const probe = cameraImage()
        return probe ? probe.displayRow(texels.map((t) => t.map(Number)), exposure, output) : null
      },
      /** The display pass's band lookup alone for each signal (percent): display RGBA bytes. Null without the linear pipeline. */
      falseColourOfSignals(signals: number[]): number[] | null {
        const probe = cameraImage()
        return probe ? probe.bands(signals) : null
      },
      /**
       * The canvas's display pixels (RGBA bytes, rows from the top) over a page rectangle, as a frame drawn now shows them (the frame is drawn
       * synchronously and read before the browser composites it; it is not counted by `frameCount`).
       */
      canvasPixels(r: PageRect): { x: number; y: number; width: number; height: number; data: number[] } | null {
        const c = canvas.getBoundingClientRect()
        const ratio = gl.getPixelRatio()
        const x = Math.max(0, Math.round((r.x - c.left) * ratio))
        const y = Math.max(0, Math.round((r.y - c.top) * ratio))
        const width = Math.min(canvas.width - x, Math.round(r.width * ratio))
        const height = Math.min(canvas.height - y, Math.round(r.height * ratio))
        if (width <= 0 || height <= 0 || !renderFrameNow()) return null
        const context = gl.getContext()
        const raw = new Uint8Array(width * height * 4)
        context.readPixels(x, canvas.height - y - height, width, height, context.RGBA, context.UNSIGNED_BYTE, raw)
        const data: number[] = []
        for (let row = height - 1; row >= 0; row--) for (let i = 0; i < width * 4; i++) data.push(raw[row * width * 4 + i]!)
        // Device pixels of the canvas, from its top left.
        return { x, y, width, height, data }
      },
      /** Test only: loses the WebGL context (WEBGL_lose_context); false when the browser cannot. */
      loseContext(): boolean {
        loseContext ??= gl.getContext().getExtension('WEBGL_lose_context')
        if (!loseContext) return false
        loseContext.loseContext()
        return true
      },
      /** Whether the renderer's WebGL context is lost now. */
      contextLost(): boolean {
        return gl.getContext().isContextLost()
      },
      /** Test only: restores a context lost with `loseContext`. */
      restoreContext(): void {
        loseContext?.restoreContext()
      },
      /**
       * The false-colour signal (percent of Rec. 709 video signal) the display pass gives the camera view's pixel at a page point, at the
       * camera's exposure, and whether it is marked clipped; null without the linear pipeline. Independent of whether false colour is shown.
       */
      cameraSignalAt(p: Point): { signal: number; clipped: boolean } | null {
        const gate = pageRect('gate')
        const probe = cameraImage()
        const iw = viewStats.cameraImageWidth
        const ih = viewStats.cameraImageHeight
        if (!gate || !probe || iw === 0) return null
        const x = Math.min(iw - 1, Math.max(0, Math.floor(((p.x - gate.left) / gate.width) * iw)))
        const y = Math.min(ih - 1, Math.max(0, Math.floor(((p.y - gate.top) / gate.height) * ih)))
        const v = probe.readSignal(x, y, 1, 1)
        return v ? { signal: v[0]!, clipped: v[1]! > 0.5 } : null
      },
      /** A digest (FNV-1a over the bytes) of the canvas's display pixels over a page rectangle, as a frame drawn now shows them, and their count. */
      canvasDigest(r: PageRect): { hash: number; bytes: number } | null {
        const c = canvas.getBoundingClientRect()
        const ratio = gl.getPixelRatio()
        const x = Math.max(0, Math.round((r.x - c.left) * ratio))
        const y = Math.max(0, Math.round((r.y - c.top) * ratio))
        const width = Math.min(canvas.width - x, Math.round(r.width * ratio))
        const height = Math.min(canvas.height - y, Math.round(r.height * ratio))
        if (width <= 0 || height <= 0 || !renderFrameNow()) return null
        const context = gl.getContext()
        const raw = new Uint8Array(width * height * 4)
        context.readPixels(x, canvas.height - y - height, width, height, context.RGBA, context.UNSIGNED_BYTE, raw)
        let hash = 0x811c9dc5
        for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw[i]!, 0x01000193) >>> 0
        return { hash, bytes: raw.length }
      },
      /** The camera view's memory: the image target's scale and samples, depth of field's working size, the budget's estimates (bytes), and three's counts. */
      cameraViewMemory() {
        const { imageScale, imageSamples, cameraImageWidth, cameraImageHeight, dofWorkingWidth, dofWorkingHeight, estimatedImageBytes, estimatedDofBytes, dofTargets } = viewStats
        const { geometries, textures } = gl.info.memory
        return { imageScale, imageSamples, imageWidth: cameraImageWidth, imageHeight: cameraImageHeight, dofWorkingWidth, dofWorkingHeight, estimatedImageBytes, estimatedDofBytes, dofTargets, geometries, textures }
      },
      /** Test only: forces the camera view's image scale (null: the memory budget's). */
      setForcedImageScale(scale: number | null): void {
        setForcedImageScale(scale)
        requestFrame()
      },
      /** The depth of field's hash pass over one tile of a known image (see DepthOfField.probeHash). */
      probeHash(colourHalfBits: number[], depth: number[]): { pieces: number[]; wide: boolean } | null {
        const probe = cameraImage()
        return probe ? probe.probeHash(colourHalfBits, depth) : null
      },
      /** Whether depth of field is needed but the camera view still shows the image without it (pixel reads must wait for false). */
      dofPending(): boolean {
        return useEditorStore.getState().dofPending
      },
      /** Test only: forces depth of field's working scale over the image (null: the memory budget's). */
      setForcedDofScale(scale: number | null): void {
        setForcedDofScale(scale)
        requestFrame()
      },
      /** Test only: the canvas's pixel ratio (to render a large gate on a small screen). */
      setPixelRatio(ratio: number): void {
        get().setDpr(ratio)
        requestFrame()
      },
      /** Test only: the rendering quality tier in use, set directly (not stored; the user's choice is made in the Quality control). */
      setQualityTier(tier: QualityTier): void {
        useEditorStore.getState().setQualityTier(tier)
      },
      /** The quality setting: the tier in use, the choice, the timing test's result and whether it is running, and the pixel ratios. */
      quality() {
        const { qualityTier, qualityChoice, qualityTest, qualityTesting } = useEditorStore.getState()
        return { tier: qualityTier, choice: qualityChoice, test: qualityTest, testing: qualityTesting, pixelRatio: gl.getPixelRatio(), devicePixelRatio: window.devicePixelRatio, deviceClass: deviceClass() }
      },
      /** Runs the timing test now (as "Re-test" does); resolves with its result and frame times. */
      async runQualityTest() {
        const result = await runQualityTest()
        return { result, run: lastQualityTestRun() }
      },
      /** The last timing test's frame times in this session (the start-up test's too), or null. */
      qualityTestRun() {
        return lastQualityTestRun()
      },
      /** The editor camera's position and the point it orbits around, in the world. */
      editorCamera(): { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } } {
        const p = camera.getWorldPosition(new THREE.Vector3())
        const t = (get().controls as { target?: THREE.Vector3 } | null)?.target ?? new THREE.Vector3()
        return { position: { x: p.x, y: p.y, z: p.z }, target: { x: t.x, y: t.y, z: t.z } }
      },
      /** The editor camera's pose (position, direction, orientation, orbit target), as `getCameraPose` gives it to the UI. */
      cameraPose(): CameraPose | null {
        return getCameraPose()
      },
      /** Where the plan draws a world point (its X and Z) on the page, from the plan's view and the editor rectangle; null with no editor view. */
      planPointAtWorld(world: { x: number; y: number; z: number }): Point | null {
        const r = planRect()
        return r ? planToScreen(useEditorStore.getState().planView, r, { x: world.x, z: world.z }) : null
      },
      /** The plan's view: the floor point at the middle of the editor rectangle, and the zoom in metres per CSS pixel. */
      planZoom(): PlanView {
        return useEditorStore.getState().planView
      },
      /** The world position of a node's object as the scene has it now (a plan drag moves it before it is committed). */
      worldPositionOf(nodeId: string): { x: number; y: number; z: number } | null {
        const object = getObject(nodeId)
        if (!object) return null
        object.updateWorldMatrix(true, false)
        const p = object.getWorldPosition(new THREE.Vector3())
        return { x: p.x, y: p.y, z: p.z }
      },
      /** How many press-and-holds (or right-clicks) the editor view has acted on, and the last one. */
      lastHold(): { count: number; event: HoldEvent | null } {
        return lastHold()
      },
      /** The scene's nodes as the document holds them (the object list is on screen only when opened). */
      sceneNodes(): { id: string; name: string; kind: string; visible: boolean; position: { x: number; y: number; z: number }; color: string | null }[] {
        return Object.values(useDocumentStore.getState().doc.nodes).map((n) => ({ id: n.id, name: n.name, kind: n.kind, visible: n.visible, position: { ...transformOf(n).position }, color: n.kind === 'prop' || n.kind === 'wall' ? n.color : null }))
      },
      /** The selection, stage and drawer of the editor, and the view's settings (Layout, Lit or Clay; the view layout; depth of field, false colour). */
      editorState(): { selectedId: string | null; stage: string; drawer: string; projection: string; viewLayout: string; insetSwapped: boolean; viewMode: string; clay: boolean; depthOfField: boolean; falseColour: boolean; gizmoMode: string } {
        const { selectedId, stage, drawer, editorProjection, viewLayout, insetSwapped, viewMode, clay, depthOfField, falseColour, gizmoMode } = useEditorStore.getState()
        return { selectedId, stage, drawer, projection: editorProjection, viewLayout, insetSwapped, viewMode, clay, depthOfField, falseColour, gizmoMode }
      },
      /** The camera the single camera view shows (the camera chosen for the view, viewCamera.ts), or null. */
      viewCameraId(): string | null {
        return activeCameraNode()?.id ?? null
      },
      /** The scene's active camera, as saved. */
      activeCameraId(): string | null {
        return useDocumentStore.getState().doc.activeCameraId
      },
      /** The scene's nodes' stored rotations (quaternions), by id. */
      nodeRotation(nodeId: string): { x: number; y: number; z: number; w: number } | null {
        const n = useDocumentStore.getState().doc.nodes[nodeId]
        return n ? { ...transformOf(n).rotation } : null
      },
      /** A wall's stored geometry (its ends on the floor, height and thickness), or null for anything else. */
      wall(nodeId: string): { start: { x: number; z: number }; end: { x: number; z: number }; height: number; thickness: number } | null {
        const n = useDocumentStore.getState().doc.nodes[nodeId]
        return n?.kind === 'wall' ? { start: { ...n.start }, end: { ...n.end }, height: n.height, thickness: n.thickness } : null
      },
      /** The world box of a node's meshes as drawn now (its object and everything under it), or null without an object or meshes. */
      nodeWorldBox(nodeId: string): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null {
        const object = getObject(nodeId)
        if (!object) return null
        const box = new THREE.Box3().setFromObject(object)
        return box.isEmpty() ? null : { min: { x: box.min.x, y: box.min.y, z: box.min.z }, max: { x: box.max.x, y: box.max.y, z: box.max.z } }
      },
      /** Whether a camera's field-of-view outline is drawn (camera-outlines design); null for a node with none. */
      cameraOutlineShown(nodeId: string): boolean | null {
        const outline = getObject(nodeId)?.getObjectByName(CAMERA_OUTLINE)
        return outline ? outline.visible : null
      },
      /** A light's, camera's or board's stored target (the base node's; null when free, undefined for anything else). */
      nodeTarget(nodeId: string): { x: number; y: number; z: number } | null | undefined {
        const n = useDocumentStore.getState().doc.nodes[nodeId]
        return n && hasTarget(n) ? (n.target ? { ...n.target } : null) : undefined
      },
      /** The 3D target marker of the selected aimed light or camera (TargetMarker): where its dot is, and whether it is editor-only; null when none is drawn. */
      targetMarker(): { at: { x: number; y: number; z: number }; editorOnly: boolean } | null {
        const marker = scene.getObjectByName('target-marker')
        const dot = marker?.getObjectByName('target-marker-dot')
        if (!marker || !dot) return null
        const at = dot.getWorldPosition(new THREE.Vector3())
        return { at: { x: at.x, y: at.y, z: at.z }, editorOnly: marker.userData[EDITOR_ONLY] === true }
      },
      /** The world direction a node's object looks along now (its local -Z; a drag in progress turns it before it is committed). */
      worldForward(nodeId: string): { x: number; y: number; z: number } | null {
        const object = getObject(nodeId)
        if (!object) return null
        object.updateWorldMatrix(true, false)
        const d = new THREE.Vector3(0, 0, -1).transformDirection(object.matrixWorld)
        return { x: d.x, y: d.y, z: d.z }
      },
      /** 'linear' (offscreen image) or 'direct' (no half-float targets). */
      cameraPipeline(): string {
        return cameraPipeline()
      },
      /** Scene renders and shadow-map passes per frame, as the view renderer counted them. */
      viewStats(): typeof viewStats {
        return { ...viewStats }
      },
      /** How many shader programs the renderer holds: steady once every view has drawn every material. */
      programs(): number {
        return gl.info.programs?.length ?? 0
      },
      /** Asks for one frame (as any change would). */
      requestFrame(): void {
        requestFrame()
      },
      /**
       * Renders `n` frames synchronously and returns each one's time in milliseconds, including the GPU's work (a one-pixel read waits for
       * it). These frames are not counted by `frameCount`. `editorOnly`: as frames asked for by the editor view's orbit alone. `pictureChanged`:
       * depth of field recomputes every pass in each, as when something the camera sees changes every frame (a drag, a focus pull).
       */
      timeFrames(n: number, editorOnly = false, pictureChanged = false): number[] {
        const ctx = gl.getContext()
        const pixel = new Uint8Array(4)
        const times: number[] = []
        for (let i = 0; i < n; i++) {
          if (pictureChanged) cameraImage()?.forgetDepthOfField()
          const t0 = performance.now()
          if (!renderFrameNow(editorOnly)) break
          ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel)
          times.push(performance.now() - t0)
        }
        return times
      },
      /** The renderer's live GPU resource counts. */
      rendererMemory(): { geometries: number; textures: number } {
        const { geometries, textures } = gl.info.memory
        return { geometries, textures }
      },
      cacheStats(): { models: number; references: number } {
        return cache?.stats() ?? { models: 0, references: 0 }
      },
      environmentStats(): { environments: number; references: number } {
        return cache?.environmentStats() ?? { environments: 0, references: 0 }
      },
      /** The scene's current image-based lighting and background, as the renderer has them. */
      sceneEnvironment(): {
        hasEnvironment: boolean
        environmentId: string | null
        environmentSize: { width: number; height: number } | null
        hasTextureBackground: boolean
        environmentIntensity: number
        backgroundIntensity: number
      } {
        const image = scene.environment?.image as { width?: number; height?: number } | undefined
        return {
          hasEnvironment: scene.environment !== null,
          environmentId: scene.environment?.uuid ?? null,
          environmentSize: image?.width && image.height ? { width: image.width, height: image.height } : null,
          hasTextureBackground: scene.background !== null && (scene.background as THREE.Texture).isTexture === true,
          environmentIntensity: scene.environmentIntensity,
          backgroundIntensity: scene.backgroundIntensity,
        }
      },
      /**
       * The linear scene luminance (Rec. 709, nits) at a page point, before exposure and tone mapping, from a float-target
       * render without helpers, gizmo and grid. Null when float render targets are unavailable.
       */
      luminanceAt(p: Point): number | null {
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        const frame = meter.capture(scene, camera, editorPixels())
        const r = rect()
        return frame.luminanceAt(((p.x - r.left) / r.width) * frame.width, ((p.y - r.top) / r.height) * frame.height)
      },
      /**
       * Like `luminanceAt`, at a node's origin, located with the camera the frame was rendered with, so a canvas that is
       * still resizing cannot put the reading off the node.
       */
      luminanceOfNode(nodeId: string): number | null {
        const object = getObject(nodeId)
        if (!object) return null
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const ndc = object.getWorldPosition(new THREE.Vector3()).project(camera)
        const frame = meter.capture(scene, camera, editorPixels())
        return frame.luminanceAt(((ndc.x + 1) / 2) * frame.width, ((1 - ndc.y) / 2) * frame.height)
      },
      /**
       * The mean linear luminance of the whole view, read at the full drawing-buffer resolution through the same float-target render as
       * `luminanceAt` (no helpers, plain-colour background left out). Null when float render targets are unavailable.
       */
      frameAverage(): number | null {
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        return meter.capture(scene, camera, editorPixels()).averageLuminance()
      },
      /** Whether this renderer can render to float targets, which every luminance reading (and Auto) needs. */
      floatRenderTargets(): boolean {
        return floatTargetsSupported(gl)
      },
      /** How many frames the viewport has rendered: it renders on demand, so an idle scene does not advance it. */
      frameCount(): number {
        return frames.current
      },
      /** Where a world point is on the page. */
      screenPointAt(world: { x: number; y: number; z: number }): Point {
        camera.updateMatrixWorld()
        return toScreen(new THREE.Vector3(world.x, world.y, world.z))
      },
      /** Depth of field's held targets by name, and whether the renderer has given each its GPU texture yet (it does when first drawn into). */
      dofAllocation(): { name: string; allocated: boolean }[] {
        return cameraImage()?.dofAllocation() ?? []
      },
      /** Every shadow-casting light's map: the size asked for and the size of the map the renderer holds (null before it draws one). */
      shadowMaps(): { type: string; mapSize: number; allocated: number | null }[] {
        const out: { type: string; mapSize: number; allocated: number | null }[] = []
        scene.traverse((o) => {
          const l = o as THREE.Light & { shadow?: THREE.LightShadow }
          if (l.isLight && l.castShadow && l.shadow) out.push({ type: l.type, mapSize: l.shadow.mapSize.x, allocated: l.shadow.map ? l.shadow.map.width : null })
        })
        return out
      },
      /** Shadow bookkeeping: how often the shadow cameras were refitted, and whether the renderer redraws the maps every frame. */
      shadowStats(): { fits: number; autoUpdate: boolean; enabled: boolean } {
        return { fits: shadowFitCount(), autoUpdate: gl.shadowMap.autoUpdate, enabled: gl.shadowMap.enabled }
      },
      /**
       * The meter's lux at a world point from light `id` alone, as it stands now (its drawn pose, the active shot's settings): the
       * inspector's At target reading anywhere (src/core/light/meter.ts `meterLux`, a meter facing the light). With `normal`, for a light
       * with a soft box: the lux on a surface facing `normal` (a meter laid on the floor), from the same face integral. Null without it.
       */
      meterLuxAt(id: string, world: { x: number; y: number; z: number }, normal?: { x: number; y: number; z: number }): number | null {
        const light = gatherBounceInput(0, false).lights.find((l) => l.id === id)
        if (!light) return null
        if (!normal) return meterLux(light, world)
        const e = emitterOf(light)
        if (e.kind !== 'area' || !e.box) return null
        return areaIlluminanceAt(e, { position: light.position, direction: light.direction, xAxis: light.xAxis }, world, normal) * gelOutputFactor(light.colorKelvin, light.gel)
      },
      /** The bounce light the last bounce pass derived (M3 Task 5c): each source kept, strongest first. */
      bounceSources(): { id: string; kind: string; lightId: string; luminance: number; irradiance: number; width: number; height: number; centre: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number } }[] {
        return lastBounceSources().map((b) => ({ id: b.id, kind: b.kind, lightId: b.lightId, luminance: b.luminance, irradiance: b.irradiance, width: b.width, height: b.height, centre: { ...b.centre }, normal: { ...b.normal } }))
      },
      /** Like `luminanceAt`, at a world point, located with the camera the frame was rendered with (a resizing canvas cannot move it). */
      luminanceAtWorld(world: { x: number; y: number; z: number }): number | null {
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const ndc = new THREE.Vector3(world.x, world.y, world.z).project(camera)
        const frame = meter.capture(scene, camera, editorPixels())
        return frame.luminanceAt(((ndc.x + 1) / 2) * frame.width, ((1 - ndc.y) / 2) * frame.height)
      },
      screenPointOf(nodeId: string): Point | null {
        const object = getObject(nodeId)
        if (!object) return null
        camera.updateMatrixWorld()
        return toScreen(object.getWorldPosition(new THREE.Vector3()))
      },
      /**
       * A page point where the gizmo would pick `handle` (for example 'Y' or 'X') in its current mode, found the
       * way the gizmo picks: the first visible pick mesh under the pointer. Searches outward from the node's origin.
       */
      gizmoHandlePoint(nodeId: string, handle: string): Point | null {
        const object = getObject(nodeId)
        const gizmo = findGizmo(scene)
        const picker = gizmo?.picker[gizmo.mode]
        if (!object || !picker) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const origin = toScreen(object.getWorldPosition(new THREE.Vector3()))
        const r = rect()
        const raycaster = new THREE.Raycaster()
        const hits = (p: Point) => {
          raycaster.setFromCamera(new THREE.Vector2(((p.x - r.left) / r.width) * 2 - 1, -((p.y - r.top) / r.height) * 2 + 1), camera)
          return raycaster.intersectObject(picker, true).find((i) => i.object.visible)?.object.name === handle
        }
        for (let radius = 0; radius <= 400; radius += 3) {
          const steps = Math.max(1, Math.round((2 * Math.PI * radius) / 3))
          for (let i = 0; i < steps; i++) {
            const a = (2 * Math.PI * i) / steps
            const p = { x: origin.x + radius * Math.cos(a), y: origin.y + radius * Math.sin(a) }
            if (hits(p)) return p
          }
        }
        return null
      },
      /**
       * The gizmo handle a press at page point `p` would pick in the gizmo's current mode (the first visible pick mesh under it), or null.
       * Reads the pick meshes as the last frame left them: it updates no matrices, so it cannot make the gizmo's state more current than a
       * real press would find it.
       */
      gizmoHandleAtPoint(p: Point): string | null {
        const gizmo = findGizmo(scene)
        const picker = gizmo?.picker[gizmo.mode]
        if (!picker) return null
        const r = rect()
        const raycaster = new THREE.Raycaster()
        raycaster.setFromCamera(new THREE.Vector2(((p.x - r.left) / r.width) * 2 - 1, -((p.y - r.top) / r.height) * 2 + 1), camera)
        return raycaster.intersectObject(picker, true).find((i) => i.object.visible)?.object.name ?? null
      },
      /**
       * The page box (CSS px) of the gizmo's drawn handles in its current mode, as the last frame left them (it updates no matrices), or null
       * with no gizmo shown.
       */
      gizmoDrawnBox(): { left: number; top: number; right: number; bottom: number } | null {
        const gizmo = findGizmo(scene)
        const drawn = gizmo?.gizmo[gizmo.mode]
        if (!drawn || !gizmo.visible) return null
        const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
        const v = new THREE.Vector3()
        for (const child of drawn.children) {
          const mesh = child as THREE.Mesh
          if (!mesh.visible || !mesh.geometry) continue
          const pos = mesh.geometry.getAttribute('position')
          for (let i = 0; i < pos.count; i++) {
            const p = toScreen(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld))
            box.left = Math.min(box.left, p.x)
            box.top = Math.min(box.top, p.y)
            box.right = Math.max(box.right, p.x)
            box.bottom = Math.max(box.bottom, p.y)
          }
        }
        return Number.isFinite(box.left) ? box : null
      },
      /** The on-page direction (unit length) in which the node's local `axis` points. */
      screenAxisOf(nodeId: string, axis: 'x' | 'y' | 'z'): Point | null {
        const object = getObject(nodeId)
        if (!object) return null
        camera.updateMatrixWorld()
        object.updateWorldMatrix(true, false)
        const a = toScreen(object.localToWorld(new THREE.Vector3()))
        const unit = new THREE.Vector3()
        unit[axis] = 1 / Math.max(object.scale[axis], 1e-6)
        const b = toScreen(object.localToWorld(unit))
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
        return { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
      },
    }
    ;(window as unknown as { __lightStudioE2E?: typeof hook }).__lightStudioE2E = hook
    return () => {
      delete (window as unknown as { __lightStudioE2E?: typeof hook }).__lightStudioE2E
      meter?.dispose()
    }
  }, [camera, canvas, scene, gl, cache, get])
  return null
}
