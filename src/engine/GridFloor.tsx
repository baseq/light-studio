import { Grid } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useRef } from 'react'
import type * as THREE from 'three'

/**
 * The editor's floor grid. It is an editor marker, so it is drawn at its own colours whatever the exposure: drei's grid material is
 * tone-mapped by default (in Lit view its lines would go black or white with the exposure) and does not take `toneMapped` as a prop, so it is
 * set on the material once mounted (which recompiles it) and a frame is asked for.
 */
export function GridFloor() {
  const ref = useRef<THREE.Mesh>(null)
  const invalidate = useThree((s) => s.invalidate)
  useLayoutEffect(() => {
    const material = ref.current?.material as THREE.Material | undefined
    if (!material || material.toneMapped === false) return
    material.toneMapped = false
    material.needsUpdate = true
    invalidate()
  }, [invalidate])
  return (
    <Grid
      ref={ref}
      args={[10, 10]}
      infiniteGrid
      cellSize={1}
      cellThickness={0.6}
      cellColor="#6b7280"
      sectionSize={5}
      sectionThickness={1.2}
      sectionColor="#9ca3af"
      fadeDistance={60}
      fadeStrength={1.5}
      raycast={() => null}
    />
  )
}
