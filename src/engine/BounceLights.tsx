import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { computeBounce, type BounceSource } from '../core/light/bounce'
import { QUALITY_TIERS } from '../core/view/quality'
import { useEditorStore } from '../store/editorStore'
import { gatherBounceInput } from './bounceInput'
import { applyDiffusion, applyFrameGlow } from './diffusion'
import { requestFrame } from './frames'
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
export function BounceLights() {
  const budget = useEditorStore((s) => QUALITY_TIERS[s.qualityTier].bounceSources)
  const group = useMemo(() => {
    const g = new THREE.Group()
    g.name = 'bounce-lights'
    return g
  }, [])
  useEffect(() => {
    dirty = true
    requestFrame()
  }, [budget])
  useEffect(
    () => () => {
      for (const l of [...group.children]) {
        group.remove(l)
        ;(l as THREE.RectAreaLight).dispose()
      }
      last = []
      applyDiffusion({})
      applyFrameGlow({})
      dirty = true
    },
    [group],
  )
  useFrame(() => {
    if (!dirty) return
    dirty = false
    const { sources, keep } = computeBounce(gatherBounceInput(budget, true))
    last = sources
    // Each diffused light keeps the rest of its output (set on the light now, so this frame draws it so).
    applyDiffusion(keep)
    applyFrameGlow(frameGlow(sources))
    // A fixed pool: the tier's budget while there is anything to light, none otherwise.
    const size = sources.length > 0 ? budget : 0
    if (size > 0) initAreaLights()
    while (group.children.length > size) {
      const l = group.children[group.children.length - 1] as THREE.RectAreaLight
      group.remove(l)
      l.dispose()
    }
    while (group.children.length < size) {
      const l = new THREE.RectAreaLight()
      l.layers.set(LIT_LAYER)
      group.add(l)
    }
    group.children.forEach((child, i) => {
      const l = child as THREE.RectAreaLight
      const s = sources[i]
      if (s) place(l, s)
      else l.intensity = 0
    })
  })
  return <primitive object={group} />
}
