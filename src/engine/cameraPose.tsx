import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'

export type CameraPose = { position: { x: number; y: number; z: number }; direction: { x: number; y: number; z: number } }

let provider: (() => CameraPose) | null = null

/** Where the editor camera is and which way it looks (unit direction), or null when there is no canvas. For `ui/`, which cannot reach the camera. */
export function getCameraPose(): CameraPose | null {
  return provider ? provider() : null
}

/** Test-only: stands in for the registered camera. */
export function setCameraPoseForTest(pose: CameraPose | null): void {
  provider = pose ? () => pose : null
}

/** Inside the canvas: registers the editor camera's pose for `getCameraPose`. */
export function CameraPoseRegistrar() {
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    provider = () => {
      camera.updateMatrixWorld()
      const p = camera.getWorldPosition(new THREE.Vector3())
      const d = camera.getWorldDirection(new THREE.Vector3())
      return { position: { x: p.x, y: p.y, z: p.z }, direction: { x: d.x, y: d.y, z: d.z } }
    }
    return () => {
      provider = null
    }
  }, [camera])
  return null
}
