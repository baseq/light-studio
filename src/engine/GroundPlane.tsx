import { useMemo } from 'react'
import * as THREE from 'three'
import { LIT_LAYER } from './views/cineCamera'

/** The ground is Lit-only: on the Lit layer alone, so the editor view in Layout view does not see it. */
const onLitLayer = (mesh: THREE.Mesh | null) => void mesh?.layers.set(LIT_LAYER)

/** Linear albedo of the ground: a neutral mid grey, the photographers' 18% card. */
const GROUND_ALBEDO = 0.18
const GROUND_SIZE = 1000

/**
 * The floor of Lit view: a large, perfectly matte, neutral plane at y = 0 that receives shadows and casts none. It is a real surface (it reflects
 * light, so a shadow on it can be seen and metered), is not a node (not saved, not in the hierarchy), cannot be picked, and is not part
 * of the scene bounds a shadow camera is fitted to. The grid draws over it.
 */
export function GroundPlane() {
  const color = useMemo(() => new THREE.Color().setRGB(GROUND_ALBEDO, GROUND_ALBEDO, GROUND_ALBEDO, THREE.LinearSRGBColorSpace), [])
  return (
    <mesh ref={onLitLayer} rotation={[-Math.PI / 2, 0, 0]} receiveShadow castShadow={false} raycast={() => null}>
      <planeGeometry args={[GROUND_SIZE, GROUND_SIZE]} />
      {/* A physically based material: only those are lit by area lights (soft boxes). specularIntensity 0 takes the dielectric's reflection
          (F0 = 4%) away, so the ground is an ideal 18% diffuse card: under a sky of E lux its luminance is 0.18 E / pi, the reference the
          environment's calibration is measured on. The sky reflection this removes is about 6% looking straight down and 12% from the default
          camera (measured). See docs/known-limitations.md. */}
      {/* The offset keeps the grid, at the same height, from fighting the ground for the depth test. */}
      <meshPhysicalMaterial color={color} roughness={1} metalness={0} specularIntensity={0} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1} />
    </mesh>
  )
}
