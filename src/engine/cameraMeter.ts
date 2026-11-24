import type { CameraNode } from '../core/schema/types'
import { useEditorStore } from '../store/editorStore'
import { environmentStatus, subscribeEnvironmentStatus } from './assets/environmentStatus'
import { modelsLoading, subscribeModelStates } from './assets/modelStatus'
import { afterNextFrame, hasMeterProbe, meterAverageLuminance, meterSupported } from './metering'
import { invalidateShadows } from './ShadowFitter'
import { litSceneMounted, litSomewhere } from './views/litSomewhere'

/** What one reading of a camera's view gave. */
export type CameraMeterResult =
  | { kind: 'reading'; average: number }
  /** The read returned null: nothing covered, or nothing lit (a covered but black image reads 0, which is no reading either). */
  | { kind: 'nothing' }
  /** No reading could be taken (no canvas or no float targets, the scene still loading, no frame came, or the view changed). */
  | { kind: 'unavailable'; reason: string }

/** How long a reading waits for the scene's files and for a rendered frame before it gives up. */
export const CAMERA_METER_WAIT_MS = 15_000

export const STILL_LOADING = 'The scene is still loading. Press Auto ISO again when it has loaded.'
export const VIEW_CHANGED = 'The view changed while metering. Press Auto ISO again.'

/** How many readings have asked for the scene lights (`meterLights`): the lights stay while any of them is still waiting. */
let borrowers = 0

const until = (ready: () => boolean, timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    const start = performance.now()
    const poll = () => {
      if (ready()) resolve(true)
      else if (performance.now() - start > timeoutMs) resolve(false)
      else setTimeout(poll, 16)
    }
    poll()
  })

const nextFrame = (timeoutMs: number, editorOnly: boolean): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    const asked = afterNextFrame(() => {
      clearTimeout(timer)
      resolve(true)
    }, editorOnly)
    if (!asked) {
      clearTimeout(timer)
      resolve(false)
    }
  })

/**
 * Meters what a camera sees, once: the mean linear luminance of its view over the sensor gate (the scene in the camera's look, before
 * exposure, false colour and depth of field), over covered pixels only (scene geometry and a drawn sky image; empty space is left out, as the
 * viewer's Auto does). Works in any layout without changing it: whenever no Lit view is on the canvas (at the start, or because the layout
 * changed while it waits) the scene lights are mounted for the reading (`meterLights`; the editor view does not see them) and taken out again
 * after it. It waits until the lights are in the scene and no model file and no environment image is still loading, then for one frame:
 * with borrowed lights a full one in which the shadow cameras are fitted to them (the reading's own render draws the maps); with the lights
 * already there an editor-only one (the camera view keeps its image), so edits not yet drawn are fitted too. `camera()` gives the camera,
 * resolved for the active shot, when the reading is taken. Renders nothing after it returns.
 */
export async function meterCamera(camera: () => CameraNode | null, waitMs = CAMERA_METER_WAIT_MS): Promise<CameraMeterResult> {
  if (!hasMeterProbe()) return { kind: 'unavailable', reason: 'There is no view to meter.' }
  if (!meterSupported()) return { kind: 'unavailable', reason: 'This device cannot meter (no float render targets).' }
  let borrowed = false
  const borrowIfNeeded = () => {
    if (borrowed || litSomewhere()) return
    borrowed = true
    if (borrowers++ === 0) useEditorStore.setState({ meterLights: true })
  }
  try {
    borrowIfNeeded()
    const ready = await until(() => {
      borrowIfNeeded()
      return litSceneMounted() && !modelsLoading() && environmentStatus() !== 'loading'
    }, waitMs)
    if (!ready) return { kind: 'unavailable', reason: litSceneMounted() ? STILL_LOADING : VIEW_CHANGED }
    // Lights just mounted: fit the shadow cameras to them. Lights already there: their maps are current or a frame is already on its way.
    if (borrowed) invalidateShadows()
    if (!(await nextFrame(waitMs, !borrowed))) return { kind: 'unavailable', reason: 'No frame was drawn to meter (is the page hidden?).' }
    const node = camera()
    if (!node) return { kind: 'unavailable', reason: 'The camera is gone.' }
    // The layout left the Lit views while the frame was awaited (the lights went with them): no reading of an unlit scene.
    if (!litSceneMounted()) return { kind: 'unavailable', reason: VIEW_CHANGED }
    const average = meterAverageLuminance('camera', node)
    return average !== null && average > 0 ? { kind: 'reading', average } : { kind: 'nothing' }
  } finally {
    if (borrowed && --borrowers === 0) useEditorStore.setState({ meterLights: false })
  }
}

/**
 * A camera's last reading describes what it saw: a model, its textures or the sky image finishing loading (or going missing) changes that,
 * so the read-out and the note are cleared then too. DOM-only state: no frame is asked for.
 */
function clearReading(): void {
  const e = useEditorStore.getState()
  if (e.cameraReading || e.cameraNote) useEditorStore.setState({ cameraReading: null, cameraNote: null })
}
subscribeModelStates(clearReading)
subscribeEnvironmentStatus(clearReading)
