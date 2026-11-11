import { DoubleSide, FrontSide } from 'three'
import type { PropNode } from '../core/schema/types'

export function PropMesh({ node }: { node: PropNode }) {
  return (
    <mesh>
      {node.shape === 'box' && <boxGeometry args={[1, 1, 1]} />}
      {node.shape === 'sphere' && <sphereGeometry args={[0.5, 32, 16]} />}
      {node.shape === 'cylinder' && <cylinderGeometry args={[0.5, 0.5, 1, 32]} />}
      {node.shape === 'plane' && <planeGeometry args={[1, 1]} />}
      <meshStandardMaterial
        color={node.color}
        roughness={0.6}
        metalness={0}
        side={node.shape === 'plane' ? DoubleSide : FrontSide}
      />
    </mesh>
  )
}
