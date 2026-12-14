import type * as THREE from 'three'
import { requestFrame } from './frames'

/**
 * Diffusion frames (M3 Task 5c-2) take the share of a light's beam they cover: the light itself keeps the rest of its output. The bounce
 * pass (BounceLights) decides each light's share (`applyDiffusion`); the light's component gives its undimmed intensity (`setDirectLight`).
 * Either order gives the light base x share, set on the three.js light directly, so a light re-rendered with a new output and a pass that
 * changes its share agree whichever comes first.
 */

let keep: Readonly<Record<string, number>> = {}
/** Every drawn light, with the node it draws (a soft-boxed lamp draws two: its face's area light and its shadow proxy). */
const lights = new Map<THREE.Light, { id: string; base: number }>()

/** A light that keeps nothing (a frame covers all its beam) is not drawn at all, so it draws no shadow map either. */
function show(light: THREE.Light, share: number, base: number): void {
  light.intensity = base * share
  light.visible = share > 0
}

const shareOf = (id: string) => (Object.hasOwn(keep, id) ? keep[id]! : 1)

/** A light's undimmed intensity (its own units: candela, nits or lux); it is drawn at that times the share it keeps. */
export function setDirectLight(id: string, light: THREE.Light, base: number): void {
  lights.set(light, { id, base })
  show(light, shareOf(id), base)
  requestFrame()
}

/** The light is gone (or replaced). */
export function removeDirectLight(id: string, light: THREE.Light): void {
  if (lights.get(light)?.id === id) lights.delete(light)
}

/** The share of its output each diffused light keeps (absent: all of it), from the last bounce pass. */
export function applyDiffusion(next: Readonly<Record<string, number>>): void {
  keep = next
  for (const [light, { id, base }] of lights) show(light, shareOf(id), base)
}

/** The share of its output a light keeps now (1 when no frame takes any). */
export function diffusionShare(id: string): number {
  return shareOf(id)
}

/**
 * A frame's cloth glows with the light it passes (its luminance, from the last bounce pass, summed over the lights through it), so the cloth
 * reads as lit from behind, as a real diffuser does. The cloth's material is registered by its frame (FrameMesh).
 */
const cloths = new Map<string, THREE.MeshStandardMaterial>()
let glow: Readonly<Record<string, { luminance: number; r: number; g: number; b: number }>> = {}

function paintCloth(id: string, m: THREE.MeshStandardMaterial): void {
  const g = Object.hasOwn(glow, id) ? glow[id]! : null
  // Linear colour (the material's emissive is linear working space), at the frame's luminance in nits.
  m.emissive.setRGB(g?.r ?? 0, g?.g ?? 0, g?.b ?? 0, 'srgb-linear')
  // The cloth is drawn part transparent: its glow is raised by its opacity so it reads at the frame's luminance where it covers.
  m.emissiveIntensity = (g?.luminance ?? 0) / Math.max(0.05, m.opacity)
}

export function setCloth(id: string, m: THREE.MeshStandardMaterial | null): void {
  if (m) {
    cloths.set(id, m)
    paintCloth(id, m)
  } else cloths.delete(id)
}

/** The frames' glow from the last pass (by frame id). */
export function applyFrameGlow(next: Readonly<Record<string, { luminance: number; r: number; g: number; b: number }>>): void {
  glow = next
  for (const [id, m] of cloths) paintCloth(id, m)
}
