import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import { getObject } from './objectRegistry'

/**
 * Test-only: with `?e2e` in the URL, exposes where a node's origin is on the page so browser tests
 * can aim at the object and its gizmo. Exposes nothing without the parameter.
 */
export function E2EHook() {
  const camera = useThree((s) => s.camera)
  const canvas = useThree((s) => s.gl.domElement)
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('e2e')) return
    const hook = {
      screenPointOf(nodeId: string): { x: number; y: number } | null {
        const object = getObject(nodeId)
        if (!object) return null
        camera.updateMatrixWorld()
        const v = object.getWorldPosition(new THREE.Vector3()).project(camera)
        const r = canvas.getBoundingClientRect()
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
      },
    }
    ;(window as unknown as { __lightStudioE2E?: typeof hook }).__lightStudioE2E = hook
    return () => {
      delete (window as unknown as { __lightStudioE2E?: typeof hook }).__lightStudioE2E
    }
  }, [camera, canvas])
  return null
}
