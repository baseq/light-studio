/**
 * Counts kept by the view renderer for the browser tests: how many scene renders and shadow-map passes each frame made. A shadow pass is
 * counted when a scene render consumed the renderer's `shadowMap.needsUpdate` (three.js clears it only after drawing the maps).
 */
export const viewStats = {
  frames: 0,
  /** Scene renders (editor view, camera view) in the last frame; metering is not part of a frame. */
  sceneRendersLastFrame: 0,
  /**
   * Whether the last frame drew the camera view's scene (1) or presented the image it kept (0: a frame asked for only by the editor view's
   * orbit controls). Also 0 when no camera view is shown.
   */
  cameraRendersLastFrame: 0,
  /** Camera-view scene renders since the canvas was made (a kept frame adds none). */
  cameraRenders: 0,
  /** Metering renders of a camera's view (outside frames) since the canvas was made. */
  cameraMeterRenders: 0,
  /** Shadow-map passes in the last frame, and the most in any frame so far. */
  shadowPassesLastFrame: 0,
  maxShadowPassesInAFrame: 0,
  shadowPasses: 0,
  /** The camera view's offscreen image in device pixels as last drawn (0 by 0 when none was): it must match the gate rectangle. */
  cameraImageWidth: 0,
  cameraImageHeight: 0,
  /** Depth of field in the last camera-view frame: whether its passes ran (and how many), or why not ('off', 'unavailable', 'under-a-pixel'). */
  dofRan: false,
  dofPassesLastFrame: 0,
  dofSkipReason: null as string | null,
  /** The nearest content in view (m, from bounding boxes), the largest blur circle it allows and the most drawn (px); whether that limited it. */
  dofNearestM: 0,
  dofLargestPx: 0,
  dofMaxDiameterPx: 0,
  blurLimited: false,
  /** Render targets the depth of field holds (0 until it first runs, and after it is freed). */
  dofTargets: 0,
  /** The image target over the gate (1, or less for a huge gate), its MSAA samples, depth of field's working size, and the budget's estimates (bytes). */
  imageScale: 0,
  imageSamples: 0,
  dofWorkingWidth: 0,
  dofWorkingHeight: 0,
  estimatedImageBytes: 0,
  /** How many times the camera view's image target has been allocated since the canvas was made. */
  imageAllocations: 0,
  estimatedDofBytes: 0,
  /** Camera helpers not drawn in the last editor-view frame because the editor camera was inside them. */
  camerasHiddenAroundEditor: 0,
}

/** Test only: a forced image scale for the camera view (null: the memory budget's). */
let forcedScale: number | null = null

export function setForcedImageScale(scale: number | null): void {
  forcedScale = scale
}

export function forcedImageScale(): number | null {
  return forcedScale
}

/** Test only: a forced working scale for depth of field, over the image (null: the memory budget's). */
let forcedDofScale: number | null = null

export function setForcedDofScale(scale: number | null): void {
  forcedDofScale = scale
}

export function forcedDofWorkingScale(): number | null {
  return forcedDofScale
}

/** Renders one frame now, synchronously, outside react-three-fiber's loop (for timing it in the browser tests); null before the renderer is up. */
let renderNow: ((editorOnly: boolean) => void) | null = null

export function setRenderNow(fn: ((editorOnly: boolean) => void) | null): void {
  renderNow = fn
}

/** `editorOnly`: render it as a frame asked for by the editor view's orbit alone (the camera view presents its kept image). */
export function renderFrameNow(editorOnly = false): boolean {
  if (!renderNow) return false
  renderNow(editorOnly)
  return true
}

/** Presents one stored pixel through the camera view's present pass and reads the display value back (see `CameraView.probe`). */
let presentProbe: ((texel: readonly number[], exposure: number) => [number, number, number]) | null = null

export function setPresentProbe(fn: typeof presentProbe): void {
  presentProbe = fn
}

export function probePresent(texel: readonly number[], exposure: number): [number, number, number] | null {
  return presentProbe ? presentProbe(texel, exposure) : null
}

/** For the browser tests: reads of the camera view's last image and blur circles (see `ViewLayout`); null without the linear pipeline. */
export type CameraImageProbe = {
  /** The blur-circle pass's value (px, signed) at a device pixel of the gate counted from its top left; null when depth of field did not run. */
  blurCircleAt(x: number, y: number): number | null
  /** The GLSL `blurCirclePx` for one object distance. */
  probeBlurCircle(lens: { focalLength: number; fNumber: number; focusDistance: number; sensorWidth: number }, objectM: number, imageWidthPx: number, maxDiameterPx: number): number
  probeHash(colourHalfBits: number[], depth: number[]): { pieces: number[]; wide: boolean }
  /** The linear image the last frame presented (after depth of field when it ran), as RGBA floats of a gate rectangle in device pixels, rows from the top. */
  readImage(x: number, y: number, width: number, height: number): Float32Array | null
  /** The false-colour signal of the image the last frame presented, at the camera's exposure: [signal, clipped, 0, 1] per pixel, rows from the top. */
  readSignal(x: number, y: number, width: number, height: number): Float32Array | null
  /** The exposure multiplier `readSignal` applies: that of the camera the image was last presented for, with its settings as last presented. */
  exposure(): number
  /** The display pass over a row of stored texels (see `CameraView.probeRow`). */
  displayRow(texels: readonly (readonly number[])[], exposure: number, output: 'display' | 'false-colour' | 'signal'): number[]
  /** The display pass's band lookup alone, for signals in percent (see `CameraView.probeBands`). */
  bands(signals: readonly number[]): number[]
  /** Forgets depth of field's last run, so the next frame recomputes every pass as when the picture changes (for timing such frames). */
  forgetDepthOfField(): void
  /** Depth of field's held targets by name, and whether each has its GPU texture yet. */
  dofAllocation(): { name: string; allocated: boolean }[]
}

let cameraImageProbe: CameraImageProbe | null = null

export function setCameraImageProbe(probe: CameraImageProbe | null): void {
  cameraImageProbe = probe
}

export function cameraImage(): CameraImageProbe | null {
  return cameraImageProbe
}

/** One shown camera view's statistics (the single view, or a grid tile), for the tests. */
export type CameraSlotStats = { cameraId: string | null; dofRan: boolean; dofTargets: number; imageBytes: number; dofBytes: number; imageWidth: number; imageHeight: number; samples: number }

let slotStats: (() => CameraSlotStats[]) | null = null

/** Set by the view renderer: each shown camera view's statistics. */
export function setCameraSlotStats(fn: (() => CameraSlotStats[]) | null): void {
  slotStats = fn
}

/** Each camera view shown by the last frame, in order (the grid's tiles), with what it holds; empty without a renderer. */
export function cameraSlotStats(): CameraSlotStats[] {
  return slotStats ? slotStats() : []
}
