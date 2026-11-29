import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { boardSurface, BOARD_THICKNESS_M, panelMetres } from '../core/scene/modifiers'
import type { BoardNode } from '../core/schema/types'
import { PLAN_HIDDEN } from './editorOnly'
import { invalidateShadows } from './ShadowFitter'

/** The stand's pole: its radius (metres) and colour. */
const POLE_RADIUS = 0.015
const POLE_COLOUR = '#2b2b2b'

const at = new THREE.Vector3()
const turn = new THREE.Quaternion()
const size = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)
const down = new THREE.Vector3()

/**
 * Stands the pole (a unit-tall cylinder, a child of the panel's node group) from the panel's centre straight down to the floor, from the
 * group's world matrix as it is drawn now: it follows a drag, and a turned parent. Called by the renderer just before it draws the pole, so
 * it costs nothing while no frame is drawn and asks for none.
 */
function standPole(this: THREE.Object3D): void {
  const group = this.parent?.parent
  if (!group) return
  group.updateWorldMatrix(true, false)
  group.matrixWorld.decompose(at, turn, size)
  const height = Math.max(0, at.y)
  // World down in the group's own space, and the length there (the group may be scaled).
  down.set(0, -1, 0).applyQuaternion(turn.invert())
  const local = height / Math.max(1e-6, Math.abs(size.y))
  this.quaternion.setFromUnitVectors(UP, down)
  this.position.copy(down).multiplyScalar(local / 2)
  this.scale.set(1, Math.max(1e-4, local), 1)
  this.updateMatrixWorld()
}

/** A panel's stand: a thin pole to the floor (see `standPole`), which casts no shadow and is not picked. */
export function Pole() {
  return (
    <mesh onBeforeRender={standPole} frustumCulled={false} castShadow={false} receiveShadow raycast={() => null}>
      <cylinderGeometry args={[POLE_RADIUS, POLE_RADIUS, 1, 8]} />
      <meshStandardMaterial color={POLE_COLOUR} roughness={0.6} metalness={0} />
    </mesh>
  )
}

/** A panel's meshes are left out of the plan's render (the overlay draws the panel: review I1). */
export const PLAN_HIDDEN_GROUP = { [PLAN_HIDDEN]: true }

/**
 * A bounce board (M3 Task 5c) in 3D: a panel 2 cm thick of its size, in its surface's colour (matte), on a single thin pole to the floor. A
 * black flag casts shadows (it cuts light); the other surfaces do not, so a white board in front of a light does not black it out. The light
 * it bounces is drawn by BounceLights.
 */
export function BoardMesh({ node }: { node: BoardNode }) {
  const surface = boardSurface(node.surface)
  const side = panelMetres(node.size)
  const colour = useMemo(() => new THREE.Color(surface.color), [surface.color])
  useEffect(() => {
    invalidateShadows()
    return () => invalidateShadows()
  }, [node.surface, node.size])
  return (
    <group userData={PLAN_HIDDEN_GROUP}>
      <mesh castShadow={surface.castsShadow} receiveShadow>
        <boxGeometry args={[side, side, BOARD_THICKNESS_M]} />
        <meshStandardMaterial color={colour} roughness={node.surface === 'silver' || node.surface === 'gold' ? 0.35 : 0.9} metalness={0} />
      </mesh>
      <Pole />
    </group>
  )
}
