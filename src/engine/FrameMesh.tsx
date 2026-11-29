import { useCallback, useEffect } from 'react'
import * as THREE from 'three'
import { panelMetres } from '../core/scene/modifiers'
import type { FrameNode } from '../core/schema/types'
import { POLE_COLOUR, POLE_RADIUS, usePole } from './BoardMesh'
import { setCloth } from './diffusion'
import { invalidateShadows } from './ShadowFitter'

/** The frame's tube: its width (metres) and colour (bare aluminium). */
const TUBE = 0.025
const TUBE_COLOUR = '#9aa0a6'
/** The cloth: white, about a third opaque, so what is behind it shows through. */
const CLOTH_OPACITY = 0.35

/**
 * A diffusion frame (M3 Task 5c-2) in 3D: a square tube outline of its size with a translucent white cloth in it (opacity 0.35, glowing with
 * the light it passes), on a pole
 * to the floor. Nothing of it casts a shadow (the light it diffuses is drawn by BounceLights, which casts none either).
 */
export function FrameMesh({ node }: { node: FrameNode }) {
  const side = panelMetres(node.size)
  const pole = usePole(node)
  const h = side / 2 - TUBE / 2
  // The cloth glows with the light it passes (diffusion.ts).
  const id = node.id
  const cloth = useCallback((m: THREE.MeshStandardMaterial | null) => setCloth(id, m), [id])
  useEffect(() => {
    invalidateShadows()
    return () => invalidateShadows()
  }, [node.size, node.material])
  const bars: { position: [number, number, number]; size: [number, number, number] }[] = [
    { position: [0, h, 0], size: [side, TUBE, TUBE] },
    { position: [0, -h, 0], size: [side, TUBE, TUBE] },
    { position: [h, 0, 0], size: [TUBE, side, TUBE] },
    { position: [-h, 0, 0], size: [TUBE, side, TUBE] },
  ]
  return (
    <>
      {bars.map((b, i) => (
        <mesh key={i} position={b.position} castShadow={false} receiveShadow>
          <boxGeometry args={b.size} />
          <meshStandardMaterial color={TUBE_COLOUR} roughness={0.5} metalness={0} />
        </mesh>
      ))}
      <mesh castShadow={false} receiveShadow={false}>
        <planeGeometry args={[side, side]} />
        <meshStandardMaterial ref={cloth} color="#ffffff" roughness={1} metalness={0} transparent opacity={CLOTH_OPACITY} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {pole && (
        <mesh position={pole.position} quaternion={pole.quaternion} castShadow={false} receiveShadow>
          <cylinderGeometry args={[POLE_RADIUS, POLE_RADIUS, pole.length, 8]} />
          <meshStandardMaterial color={POLE_COLOUR} roughness={0.6} metalness={0} />
        </mesh>
      )}
    </>
  )
}
