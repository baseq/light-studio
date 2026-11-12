/**
 * Counts kept by the view renderer for the browser tests: how many scene renders and shadow-map passes each frame made. A shadow pass is
 * counted when a scene render consumed the renderer's `shadowMap.needsUpdate` (three.js clears it only after drawing the maps).
 */
export const viewStats = {
  frames: 0,
  /** Scene renders (editor view, camera view) in the last frame; metering is not part of a frame. */
  sceneRendersLastFrame: 0,
  /** Shadow-map passes in the last frame, and the most in any frame so far. */
  shadowPassesLastFrame: 0,
  maxShadowPassesInAFrame: 0,
  shadowPasses: 0,
  /** The camera view's offscreen image in device pixels as last drawn (0 by 0 when none was): it must match the gate rectangle. */
  cameraImageWidth: 0,
  cameraImageHeight: 0,
}

/** Renders one frame now, synchronously, outside react-three-fiber's loop (for timing it in the browser tests); null before the renderer is up. */
let renderNow: (() => void) | null = null

export function setRenderNow(fn: (() => void) | null): void {
  renderNow = fn
}

export function renderFrameNow(): boolean {
  if (!renderNow) return false
  renderNow()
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
