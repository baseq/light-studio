import { useEffect } from 'react'
import { Color, DoubleSide, FrontSide, LinearSRGBColorSpace, MeshStandardMaterial } from 'three'
import type { PropNode } from '../core/schema/types'
import { useEditorStore } from '../store/editorStore'
import { CLAY } from './clay'
import { invalidateShadows } from './ShadowFitter'

/**
 * Reference-ball materials, one each for every ball in the scene. They are not Clay's to change. They live for the page: two small
 * materials, never disposed, so the renderer's program for them is reused when balls come and go.
 */
let chrome: MeshStandardMaterial | undefined
let grey18: MeshStandardMaterial | undefined

/** A mirror: white, fully metallic, almost smooth. It shows the environment (the plain background when there is none). */
function chromeMaterial(): MeshStandardMaterial {
  return (chrome ??= new MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.02 }))
}

/** Photographic mid grey: 18 percent reflectance, set in linear space (an sRGB hex would give about 0.21), fully rough and not metallic. */
function grey18Material(): MeshStandardMaterial {
  return (grey18 ??= new MeshStandardMaterial({ color: new Color().setRGB(0.18, 0.18, 0.18, LinearSRGBColorSpace), metalness: 0, roughness: 1 }))
}

export function PropMesh({ node }: { node: PropNode }) {
  const clay = useEditorStore((s) => s.clay)
  useEffect(() => {
    invalidateShadows()
    return () => invalidateShadows()
  }, [node.shape, node.castShadow])
  const side = node.shape === 'plane' ? DoubleSide : FrontSide
  return (
    <mesh castShadow={node.castShadow} receiveShadow={node.receiveShadow}>
      {node.shape === 'box' && <boxGeometry args={[1, 1, 1]} />}
      {node.shape === 'sphere' && <sphereGeometry args={[0.5, 32, 16]} />}
      {node.shape === 'cylinder' && <cylinderGeometry args={[0.5, 0.5, 1, 32]} />}
      {node.shape === 'plane' && <planeGeometry args={[1, 1]} />}
      {node.surface === 'chrome' && <primitive object={chromeMaterial()} attach="material" dispose={null} />}
      {node.surface === 'grey18' && <primitive object={grey18Material()} attach="material" dispose={null} />}
      {node.surface === 'paint' &&
        (clay ? (
          <meshStandardMaterial key="clay" color={CLAY.color} roughness={CLAY.roughness} metalness={CLAY.metalness} side={side} />
        ) : (
          <meshStandardMaterial key="paint" color={node.color} roughness={0.6} metalness={0} side={side} />
        ))}
    </mesh>
  )
}
