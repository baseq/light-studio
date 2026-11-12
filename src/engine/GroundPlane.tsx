import { useMemo } from 'react'
import * as THREE from 'three'

/** Linear albedo of the ground: a neutral mid grey, the photographers' 18% card. */
const GROUND_ALBEDO = 0.18
const GROUND_SIZE = 1000

/**
 * The floor of Lit view: a large matte neutral plane at y = 0 that receives shadows and casts none. It is a real surface (it reflects
 * light, so a shadow on it can be seen and metered), is not a node (not saved, not in the hierarchy), cannot be picked, and is not part
 * of the scene bounds a shadow camera is fitted to. The grid draws over it.
 */
export function GroundPlane() {
  const color = useMemo(() => new THREE.Color().setRGB(GROUND_ALBEDO, GROUND_ALBEDO, GROUND_ALBEDO, THREE.LinearSRGBColorSpace), [])
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow castShadow={false} raycast={() => null}>
      <planeGeometry args={[GROUND_SIZE, GROUND_SIZE]} />
      {/* Lambert is the fully matte (roughness 1) case without a specular term, which is what a full-screen surface can afford: a standard material halved the frame rate. */}
      {/* The offset keeps the grid, at the same height, from fighting the ground for the depth test. */}
      <meshLambertMaterial color={color} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1} />
    </mesh>
  )
}
