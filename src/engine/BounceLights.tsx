import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { computeBounce, FRAME_SPOT_MAP_SIZE, withFrameShadows, type BounceSource, type FrameSpot } from '../core/light/bounce'
import { cappedShadowMapSize, QUALITY_TIERS } from '../core/view/quality'
import { useEditorStore } from '../store/editorStore'
import { installAreaLightMask, setAreaLightMask } from './areaLightMask'
import { gatherBounceInput } from './bounceInput'
import { setShadowSource } from './pcss'
import { applyDiffusion, applyFrameGlow } from './diffusion'
import { invalidateShadows } from './ShadowFitter'
import { SHADOW_BIAS, SHADOW_NORMAL_BIAS } from './shadows'
import { LIT_LAYER } from './views/cineCamera'

/**
 * Approximate bounce light (M3 Task 5c): the area lights the bounce pass (src/core/light/bounce.ts) derives from the scene's lights and
 * surfaces, and the diffusion frames' soft sources (each diffused light keeping the rest of its output: diffusion.ts). They are not nodes: not saved, not picked (a light is never raycast), in no list of lights, and drawn by no helper. Like the
 * scene's lights they are on the Lit layer only, so Lit views see them, the editor view in Layout view and the plan do not.
 *
 * The pass runs only when something it depends on changed (`invalidateBounce`: every document change, a drag preview, a model loading, the
 * quality tier), in the next frame that is drawn anyway, before it is drawn: never per frame, and it asks for no frame of its own beyond
 * the one a change asks for. The lights are a fixed pool of the tier's `bounceSources` while any source exists (unused ones dark), so the
 * renderer's programs, which depend on how many area lights there are, are not rebuilt as sources come and go during a drag.
 */

let dirty = true

/** Something the bounce depends on changed: it is computed again before the next frame is drawn. */
export function invalidateBounce(): void {
  dirty = true
}

let last: BounceSource[] = []

/** The sources the last pass kept (for the browser tests and the speed measurement). */
export function lastBounceSources(): readonly BounceSource[] {
  return last
}

let uniformsReady = false
function initAreaLights() {
  if (uniformsReady) return
  RectAreaLightUniformsLib.init()
  installAreaLightMask()
  uniformsReady = true
}

const x = new THREE.Vector3()
const y = new THREE.Vector3()
const z = new THREE.Vector3()
const basis = new THREE.Matrix4()

/** Puts an area light where a source is: its local X along the source's width, Y along its height, and its -Z (the way it shines) along the source's normal. */
function place(light: THREE.RectAreaLight, s: BounceSource): void {
  z.set(-s.normal.x, -s.normal.y, -s.normal.z)
  x.set(s.xAxis.x, s.xAxis.y, s.xAxis.z)
  y.crossVectors(z, x)
  basis.makeBasis(x, y, z)
  light.quaternion.setFromRotationMatrix(basis)
  light.position.set(s.centre.x, s.centre.y, s.centre.z)
  light.width = s.width
  light.height = s.height
  light.color.setRGB(s.color.r, s.color.g, s.color.b, THREE.LinearSRGBColorSpace)
  light.intensity = s.luminance
  light.updateMatrixWorld()
}

/** Each frame's glow: the luminance of its sources (one per light through it), summed, in their luminance-weighted colour. */
function frameGlow(sources: readonly BounceSource[]): Record<string, { luminance: number; r: number; g: number; b: number }> {
  const out: Record<string, { luminance: number; r: number; g: number; b: number }> = {}
  for (const s of sources) {
    if (s.kind !== 'frame') continue
    const id = s.id.slice(0, s.id.lastIndexOf(':' + s.lightId))
    const g = (out[id] ??= { luminance: 0, r: 0, g: 0, b: 0 })
    const w = g.luminance + s.luminance
    if (w > 0) {
      g.r = (g.r * g.luminance + s.color.r * s.luminance) / w
      g.g = (g.g * g.luminance + s.color.g * s.luminance) / w
      g.b = (g.b * g.luminance + s.color.b * s.luminance) / w
    }
    g.luminance = w
  }
  return out
}

/** Mounted with the scene's lights (while some view is Lit). */
/** The userData flag on the derived lights' group: scene traversals, metering helpers and light lists leave these lights out. */
export const DERIVED_LIGHTS = 'derivedLights'

let spotLights: THREE.SpotLight[] = []

/** The frames' shadow-casting spot lights in the scene now: the shadow fitter fits them with the scene's own (they are not under its root). */
export function bounceShadowLights(): readonly THREE.SpotLight[] {
  return spotLights
}

const dir = new THREE.Vector3()
const frameX = new THREE.Vector3()
const frameY = new THREE.Vector3()
const frameBasis = new THREE.Matrix4()

/** Puts a frame's spot light where the pass says, aimed through its target (a child of the group, so it stays in the world's frame). */
function placeSpot(light: THREE.SpotLight, s: FrameSpot): void {
  light.position.set(s.position.x, s.position.y, s.position.z)
  dir.set(s.direction.x, s.direction.y, s.direction.z)
  light.target.position.copy(light.position).add(dir)
  light.angle = (s.coneDeg * Math.PI) / 360
  light.penumbra = s.penumbra
  light.decay = 2
  light.distance = 0
  light.intensity = s.candela
  light.color.setRGB(s.color.r, s.color.g, s.color.b, THREE.LinearSRGBColorSpace)
  // Its shadow is as soft as the frame is large, each side along its own axis, measured from the cloth (PCSS: src/engine/pcss.ts): turned
  // so its +X is the frame's width axis (three.js aims it by its target, so its own turn carries only that).
  frameX.set(s.xAxis.x, s.xAxis.y, s.xAxis.z)
  frameY.crossVectors(dir, frameX)
  light.quaternion.setFromRotationMatrix(frameBasis.makeBasis(frameX, frameY, dir))
  setShadowSource(light, { widthM: s.widthM, heightM: s.heightM, faceOffsetM: s.faceOffsetM })
  light.shadow.bias = SHADOW_BIAS
  light.shadow.normalBias = SHADOW_NORMAL_BIAS
  light.updateMatrixWorld()
  light.target.updateMatrixWorld()
}

/**
 * Mounted with the scene's lights (while some view is Lit). Runs before the shadow fitter in each frame (priority -1; ShadowFitter is 0),
 * so a frame's spot light that moved, or is new, is fitted and its shadow drawn in the same frame.
 */
export function BounceLights() {
  const tier = useEditorStore((s) => s.qualityTier)
  const budget = QUALITY_TIERS[tier].bounceSources
  const shadows = QUALITY_TIERS[tier].frameShadowLights
  const mapSize = cappedShadowMapSize(tier, FRAME_SPOT_MAP_SIZE)
  const group = useMemo(() => {
    const g = new THREE.Group()
    g.name = 'bounce-lights'
    g.userData[DERIVED_LIGHTS] = true
    return g
  }, [])
  const area = useMemo(() => new THREE.Group(), [])
  const spots = useMemo(() => new THREE.Group(), [])
  useEffect(() => {
    group.add(area, spots)
  }, [group, area, spots])
  // A new tier: the pools change size, and a spot light's map with them (the shadows are redrawn, and the pass runs, in the next frame).
  useEffect(() => invalidateShadows(), [budget, shadows, mapSize])
  useEffect(
    () => () => {
      for (const pool of [area, spots])
        for (const l of [...pool.children]) {
          pool.remove(l)
          // A frame's spot leaves the shadow sources too (as when its frame goes): pcss would otherwise keep it, and refill its arrays.
          if ((l as THREE.SpotLight).isSpotLight) setShadowSource(l as THREE.SpotLight, null)
          if ((l as THREE.Light).isLight) (l as THREE.Light).dispose()
        }
      spotLights = []
      last = []
      applyDiffusion({})
      applyFrameGlow({})
      dirty = true
    },
    [area, spots],
  )
  useFrame(() => {
    if (!dirty) return
    dirty = false
    const result = computeBounce(gatherBounceInput(budget, true))
    // The strongest frame sources also cast a soft shadow, through a spot light at the frame that takes a share of their light.
    const { sources, spots: frameSpots } = withFrameShadows(result.sources, shadows)
    last = sources
    // Each diffused light keeps the rest of its output (set on the light now, so this frame draws it so).
    applyDiffusion(result.keep)
    applyFrameGlow(frameGlow(result.sources))
    // A fixed pool of area lights: the tier's budget while there is anything to light, none otherwise.
    const size = sources.length > 0 ? budget : 0
    if (size > 0) initAreaLights()
    while (area.children.length > size) {
      const l = area.children[area.children.length - 1] as THREE.RectAreaLight
      area.remove(l)
      l.dispose()
    }
    while (area.children.length < size) {
      const l = new THREE.RectAreaLight()
      l.layers.set(LIT_LAYER)
      // A surface's or a frame's bounce is a Lambertian face: no angular mask (areaLightMask.ts).
      setAreaLightMask(l, null)
      area.add(l)
    }
    area.children.forEach((child, i) => {
      const l = child as THREE.RectAreaLight
      const s = sources[i]
      if (s) place(l, s)
      else l.intensity = 0
    })
    // One shadow-casting spot per frame source that has one, and no more: a spare one would still draw a shadow map. (Programs are rebuilt when
    // their number changes: a frame coming into or out of a beam, not every drag move.)
    while (spots.children.length > frameSpots.length * 2) {
      const l = spots.children[spots.children.length - 2] as THREE.SpotLight
      spots.remove(l, l.target)
      setShadowSource(l, null)
      l.dispose()
    }
    while (spots.children.length < frameSpots.length * 2) {
      const l = new THREE.SpotLight()
      l.layers.set(LIT_LAYER)
      l.castShadow = true
      spots.add(l, l.target)
    }
    spotLights = spots.children.filter((c): c is THREE.SpotLight => (c as THREE.SpotLight).isSpotLight === true)
    spotLights.forEach((l, i) => {
      if (l.shadow.mapSize.x !== mapSize) {
        l.shadow.dispose()
        l.shadow.map = null
        l.shadow.mapSize.set(mapSize, mapSize)
      }
      placeSpot(l, frameSpots[i]!)
    })
  }, -1)
  return <primitive object={group} />
}
