import { useCallback, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { CameraNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { frustumPoints } from './cameraFrustum'
import { BODY_CENTRE_Z, BODY_SIZE, CAMERA_OUTLINE, cameraOutlineShown, LENS_LENGTH, LENS_RADIUS, PICK_CENTRE_Z, PICK_SIZE, registerCameraHelper } from './cameraHelpers'
import { requestEditorFrame } from './frames'
import { EDITOR_ONLY } from './metering'

/** The helper colours, as sRGB hex: the active camera is drawn in a different colour from the others. */
export const CAMERA_COLOUR = '#5cc8ff'
export const ACTIVE_CAMERA_COLOUR = '#ffb02e'
const BODY_FILL = '#2c3038'

/**
 * What a camera looks like in the editor: a small body, the frustum of its field of view out to the focus distance with the focus plane drawn,
 * and a larger invisible box to tap. Unlit, not tone-mapped, never casts or receives shadows, and left out of metering. `node` is already
 * resolved for the active shot. Not drawn in the editor view while the editor camera is inside it (see `hideCameraHelpersAround`).
 */
export function CameraObject({ node }: { node: CameraNode }) {
  const active = useDocumentStore((s) => s.doc.activeCameraId === node.id)
  // The field-of-view outline only where it helps (camera-outlines design): every camera's in the Camera stage, the selected one's, and in
  // the Light stage the active one's.
  const outline = useEditorStore((s) => cameraOutlineShown(s.stage, s.selectedId === node.id, active))
  useEffect(() => requestEditorFrame(), [outline])
  const { sensorWidth, sensorHeight, focalLength, focusDistance } = node
  const colour = active ? ACTIVE_CAMERA_COLOUR : CAMERA_COLOUR
  const frustum = useMemo(() => new THREE.BufferGeometry().setFromPoints(frustumPoints(sensorWidth, sensorHeight, focalLength, focusDistance).map((p) => new THREE.Vector3(...p))), [sensorWidth, sensorHeight, focalLength, focusDistance])
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(...BODY_SIZE)), [])
  useEffect(() => () => frustum.dispose(), [frustum])
  useEffect(() => () => edges.dispose(), [edges])
  // Stable, so React does not unregister and re-register on every render; the returned function unregisters on unmount.
  const register = useCallback((group: THREE.Group | null) => (group ? registerCameraHelper(group) : undefined), [])
  return (
    <group ref={register} userData={{ [EDITOR_ONLY]: true }}>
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
      <lineSegments name={CAMERA_OUTLINE} visible={outline} geometry={frustum} raycast={() => null} frustumCulled={false} castShadow={false} receiveShadow={false}>
        <lineBasicMaterial color={colour} toneMapped={false} />
      </lineSegments>
      <mesh position={[0, 0, PICK_CENTRE_Z]} castShadow={false} receiveShadow={false}>
        <boxGeometry args={PICK_SIZE} />
        <meshBasicMaterial visible={false} toneMapped={false} />
      </mesh>
    </group>
  )
}
