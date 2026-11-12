import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { CameraNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { frustumPoints } from './cameraFrustum'
import { EDITOR_ONLY } from './metering'

/** The helper colours, as sRGB hex: the active camera is drawn in a different colour from the others. */
export const CAMERA_COLOUR = '#5cc8ff'
export const ACTIVE_CAMERA_COLOUR = '#ffb02e'
const BODY_FILL = '#2c3038'

/** The camera body, in local space (the lens looks along -Z): a box with a lens barrel in front of it. */
const BODY_SIZE: [number, number, number] = [0.21, 0.27, 0.45]
const BODY_CENTRE_Z = 0.08
const LENS_RADIUS = 0.085
const LENS_LENGTH = 0.18
/** The tappable volume is the body and lens barrel's own bounds plus this margin on every side (metres). */
const PICK_MARGIN = 0.05
const LENS_FRONT_Z = BODY_CENTRE_Z - BODY_SIZE[2] / 2 - LENS_LENGTH
const BODY_BACK_Z = BODY_CENTRE_Z + BODY_SIZE[2] / 2
const PICK_SIZE: [number, number, number] = [BODY_SIZE[0] + 2 * PICK_MARGIN, BODY_SIZE[1] + 2 * PICK_MARGIN, BODY_BACK_Z - LENS_FRONT_Z + 2 * PICK_MARGIN]
const PICK_CENTRE_Z = (BODY_BACK_Z + LENS_FRONT_Z) / 2

/**
 * What a camera looks like in the editor: a small body, the frustum of its field of view out to the focus distance with the focus plane drawn,
 * and a larger invisible box to tap. Unlit, not tone-mapped, never casts or receives shadows, and left out of metering. `node` is already
 * resolved for the active shot.
 */
export function CameraObject({ node }: { node: CameraNode }) {
  const active = useDocumentStore((s) => s.doc.activeCameraId === node.id)
  const { sensorWidth, sensorHeight, focalLength, focusDistance } = node
  const colour = active ? ACTIVE_CAMERA_COLOUR : CAMERA_COLOUR
  const frustum = useMemo(() => new THREE.BufferGeometry().setFromPoints(frustumPoints(sensorWidth, sensorHeight, focalLength, focusDistance).map((p) => new THREE.Vector3(...p))), [sensorWidth, sensorHeight, focalLength, focusDistance])
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(...BODY_SIZE)), [])
  useEffect(() => () => frustum.dispose(), [frustum])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <group userData={{ [EDITOR_ONLY]: true }}>
      <mesh position={[0, 0, BODY_CENTRE_Z]} castShadow={false} receiveShadow={false}>
        <boxGeometry args={BODY_SIZE} />
        <meshBasicMaterial color={BODY_FILL} toneMapped={false} />
      </mesh>
      <lineSegments position={[0, 0, BODY_CENTRE_Z]} geometry={edges} raycast={() => null}>
        <lineBasicMaterial color={colour} toneMapped={false} />
      </lineSegments>
      <mesh position={[0, 0, -LENS_LENGTH / 2 - BODY_SIZE[2] / 2 + BODY_CENTRE_Z]} rotation={[Math.PI / 2, 0, 0]} castShadow={false} receiveShadow={false}>
        <cylinderGeometry args={[LENS_RADIUS, LENS_RADIUS, LENS_LENGTH, 20]} />
        <meshBasicMaterial color={colour} toneMapped={false} />
      </mesh>
      <lineSegments geometry={frustum} raycast={() => null} frustumCulled={false} castShadow={false} receiveShadow={false}>
        <lineBasicMaterial color={colour} toneMapped={false} />
      </lineSegments>
      <mesh position={[0, 0, PICK_CENTRE_Z]} castShadow={false} receiveShadow={false}>
        <boxGeometry args={PICK_SIZE} />
        <meshBasicMaterial visible={false} toneMapped={false} />
      </mesh>
    </group>
  )
}
