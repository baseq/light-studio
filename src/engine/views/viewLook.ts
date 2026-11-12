import * as THREE from 'three'
import { resumeClay, suspendClay } from '../clay'
import { hideEditorOnly, showHidden } from '../metering'

/**
 * How the scene looks to the camera view, which is always Lit, shows real materials and no editor objects, whatever the editor view shows.
 * The scene graph is shared: it rests in the editor view's look (what the Environment, Exposure and Clay controls set), and the camera view
 * puts its own look on for its render and takes it off again (`enterCameraLook` / `leaveCameraLook`).
 *
 * - Lights and the ground: on `LIT_LAYER` (see cineCamera.ts), which the camera view's camera always enables.
 * - Environment and background: the Lit view's, published here by the Environment component (`setLitEnvironment`).
 * - Clay: suspended (clay.ts).
 * - Editor-only objects (helpers, gizmo, grid, work light): hidden by `hideEditorOnly` (metering.ts), the same mechanism metering uses.
 */
export type LitEnvironment = {
  environment: THREE.Texture | null
  environmentIntensity: number
  /** An image (drawn by the scene) or a plain colour (not light: shown untouched where nothing is drawn). */
  background: THREE.Texture | THREE.Color
  backgroundIntensity: number
}

const NEUTRAL = new THREE.Color('#222222')
let lit: LitEnvironment = { environment: null, environmentIntensity: 1, background: NEUTRAL, backgroundIntensity: 1 }

/** The Lit view's environment and background, set by the Environment component in either editor view mode. */
export function setLitEnvironment(next: LitEnvironment): void {
  lit = next
}

export function litEnvironment(): LitEnvironment {
  return lit
}

/** What `enterCameraLook` changed, to be put back by `leaveCameraLook`. Reused every frame. */
export type SavedLook = {
  hidden: THREE.Object3D[]
  environment: THREE.Texture | null
  environmentIntensity: number
  background: THREE.Scene['background']
  backgroundIntensity: number
  /** The plain colour the camera view shows where nothing is drawn (copied from the Lit look). */
  plainBackground: THREE.Color
}

export function createSavedLook(): SavedLook {
  return { hidden: [], environment: null, environmentIntensity: 1, background: null, backgroundIntensity: 1, plainBackground: new THREE.Color() }
}

/** Puts the camera view's look on the scene; returns with `saved` holding what to restore. */
export function enterCameraLook(scene: THREE.Scene, saved: SavedLook): void {
  saved.environment = scene.environment
  saved.environmentIntensity = scene.environmentIntensity
  saved.background = scene.background
  saved.backgroundIntensity = scene.backgroundIntensity
  scene.environment = lit.environment
  scene.environmentIntensity = lit.environmentIntensity
  scene.backgroundIntensity = lit.backgroundIntensity
  if ((lit.background as THREE.Texture).isTexture) {
    scene.background = lit.background as THREE.Texture
    saved.plainBackground.setRGB(0, 0, 0)
  } else {
    // A plain colour lights nothing: the scene draws over a transparent clear and the colour is put where nothing was drawn.
    scene.background = null
    saved.plainBackground.copy(lit.background as THREE.Color)
  }
  suspendClay()
  hideEditorOnly(scene, saved.hidden)
}

/** Takes the camera view's look off again: the scene is back in the editor view's look. */
export function leaveCameraLook(scene: THREE.Scene, saved: SavedLook): void {
  showHidden(saved.hidden)
  resumeClay()
  scene.environment = saved.environment
  scene.environmentIntensity = saved.environmentIntensity
  scene.background = saved.background
  scene.backgroundIntensity = saved.backgroundIntensity
}
