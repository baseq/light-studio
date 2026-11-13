import type { CameraNode } from '../core/schema/types'
import { useEditorStore } from '../store/editorStore'
import { environmentStatus } from './assets/environmentStatus'
import { modelsLoading } from './assets/modelStatus'
import { afterNextFrame, hasMeterProbe, meterAverageLuminance, meterSupported } from './metering'
import { invalidateShadows } from './ShadowFitter'
import { litSceneMounted, litSomewhere } from './views/litSomewhere'

/** What one reading of a camera's view gave. */
export type CameraMeterResult =
  | { kind: 'reading'; average: number }
  /** The read returned null: nothing covered, or nothing lit (a covered but black image reads 0, which is no reading either). */
  | { kind: 'nothing' }
  /** No reading could be taken (no canvas or no float targets, the scene still loading, or no frame came). */
  | { kind: 'unavailable'; reason: string }

/** How long a reading waits for the scene's files and for a rendered frame before it gives up. */
export const CAMERA_METER_WAIT_MS = 15_000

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

const nextFrame = (timeoutMs: number): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    if (
      !afterNextFrame(() => {
        clearTimeout(timer)
        resolve(true)
      })
    ) {
      clearTimeout(timer)
      resolve(false)
    }
  })

/**
 * Meters what a camera sees, once: the mean linear luminance of its view over the sensor gate (the scene in the camera's look, before
 * exposure, false colour and depth of field), over covered pixels only (scene geometry and a drawn sky image; empty space is left out, as the
 * viewer's Auto does). Works in any layout without changing it: with no Lit view on the canvas the scene lights are mounted for the reading
 * (`meterLights`; the editor view does not see them) and taken out again after it. It waits until the lights are in the scene, no model
 * file and no environment image is still loading, and a frame has run with them (shadow cameras fitted); the reading's own render draws the
 * shadow maps. `camera()` gives the camera, resolved for the active shot, when the reading is taken. Renders nothing after it returns.
 */
export async function meterCamera(camera: () => CameraNode | null, waitMs = CAMERA_METER_WAIT_MS): Promise<CameraMeterResult> {
  if (!hasMeterProbe()) return { kind: 'unavailable', reason: 'There is no view to meter.' }
  if (!meterSupported()) return { kind: 'unavailable', reason: 'This device cannot meter (no float render targets).' }
  const borrowed = !litSomewhere()
  if (borrowed && borrowers++ === 0) useEditorStore.setState({ meterLights: true })
  try {
    const ready = await until(() => litSceneMounted() && !modelsLoading() && environmentStatus() !== 'loading', waitMs)
    if (!ready) return { kind: 'unavailable', reason: 'The scene is still loading: press Auto again when it has loaded.' }
    // The shadow cameras are refitted to the lights now in the scene in the frame this asks for; the reading's render draws the maps.
    invalidateShadows()
    if (!(await nextFrame(waitMs))) return { kind: 'unavailable', reason: 'No frame was drawn to meter (is the page hidden?).' }
    const node = camera()
    if (!node) return { kind: 'unavailable', reason: 'The camera is gone.' }
    if (!litSceneMounted()) return { kind: 'unavailable', reason: 'The lights left the scene during the reading: press Auto again.' }
    const average = meterAverageLuminance('camera', node)
    return average !== null && average > 0 ? { kind: 'reading', average } : { kind: 'nothing' }
  } finally {
    if (borrowed && --borrowers === 0) useEditorStore.setState({ meterLights: false })
  }
}
