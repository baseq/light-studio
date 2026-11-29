import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { rotateVector } from '../core/scene/aim'
import { boardSurface, BOARD_THICKNESS_M, panelMetres } from '../core/scene/modifiers'
import { parentToWorld } from '../core/scene/world'
import type { BoardNode, FrameNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { activeShot } from '../store/resolvedNode'
import { invalidateShadows } from './ShadowFitter'

/** The stand's pole: its radius (metres). */
export const POLE_RADIUS = 0.015
export const POLE_COLOUR = '#2b2b2b'

/**
 * Where a panel's stand goes, in the panel's own space: from its centre straight down (in the world) to the floor. Read from the stored
 * transform (and its parents'), so during a drag the pole moves with the panel and is put right when the drag is committed.
 */
export function usePole(node: BoardNode | FrameNode): { position: [number, number, number]; quaternion: [number, number, number, number]; length: number } | null {
  const height = useDocumentStore((s) => (Object.hasOwn(s.doc.nodes, node.id) ? parentToWorld(s.doc, activeShot(), node.parentId, node.transform.position).y : 0))
  const q = node.transform.rotation
  return useMemo(() => {
    if (!(height > 0)) return null
    // World down, in the panel's own (unscaled) space.
    const down = rotateVector({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, { x: 0, y: -1, z: 0 })
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(down.x, down.y, down.z).normalize())
    return { position: [(down.x * height) / 2, (down.y * height) / 2, (down.z * height) / 2], quaternion: [turn.x, turn.y, turn.z, turn.w], length: height }
  }, [height, q.x, q.y, q.z, q.w])
}

/**
 * A bounce board (M3 Task 5c) in 3D: a panel 2 cm thick of its size, in its surface's colour (matte), on a single thin pole to the floor. A
 * black flag casts shadows (it cuts light); the other surfaces do not, so a white board in front of a light does not black it out. The light
 * it bounces is drawn by BounceLights.
 */
export function BoardMesh({ node }: { node: BoardNode }) {
  const surface = boardSurface(node.surface)
  const side = panelMetres(node.size)
  const pole = usePole(node)
  const colour = useMemo(() => new THREE.Color(surface.color), [surface.color])
  useEffect(() => {
    invalidateShadows()
    return () => invalidateShadows()
  }, [node.surface, node.size])
  return (
    <>
      <mesh castShadow={surface.castsShadow} receiveShadow>
        <boxGeometry args={[side, side, BOARD_THICKNESS_M]} />
        <meshStandardMaterial color={colour} roughness={node.surface === 'silver' || node.surface === 'gold' ? 0.35 : 0.9} metalness={0} />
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
