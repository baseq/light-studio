import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'

export type CameraPose = {
  position: { x: number; y: number; z: number }
  direction: { x: number; y: number; z: number }
  /** The camera's world orientation as a unit quaternion: the rotation that turns a camera looking along -Z with +Y up into this one. */
  rotation: { x: number; y: number; z: number; w: number }
  /** The point the editor view orbits around (the world origin until the view is panned, and when there are no orbit controls). */
  target: { x: number; y: number; z: number }
}

let provider: (() => CameraPose) | null = null

/** Where the editor camera is, which way it looks (unit direction), its orientation and the point its view orbits around (`target`), or null when there is no canvas. For `ui/`, which cannot reach the camera. */
export function getCameraPose(): CameraPose | null {
  return provider ? provider() : null
}

/** Inside the canvas: registers the editor camera's pose for `getCameraPose`. */
export function CameraPoseRegistrar() {
  const camera = useThree((s) => s.camera)
  const get = useThree((s) => s.get)
  useEffect(() => {
    provider = () => {
      camera.updateMatrixWorld()
      const p = camera.getWorldPosition(new THREE.Vector3())
      const d = camera.getWorldDirection(new THREE.Vector3())
      const q = camera.getWorldQuaternion(new THREE.Quaternion())
      const t = (get().controls as { target?: THREE.Vector3 } | null)?.target
      return { position: { x: p.x, y: p.y, z: p.z }, direction: { x: d.x, y: d.y, z: d.z }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w }, target: t ? { x: t.x, y: t.y, z: t.z } : { x: 0, y: 0, z: 0 } }
    }
    return () => {
      provider = null
    }
  }, [camera, get])
  return null
}
