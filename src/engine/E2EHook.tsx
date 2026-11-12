import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useAssetCache } from './assets/AssetCacheProvider'
import { createMeter, floatTargetsSupported, type Meter } from './metering'
import { getObject } from './objectRegistry'
import { shadowFitCount } from './ShadowFitter'

type Point = { x: number; y: number }

/** The transform gizmo's pick meshes, as three-stdlib builds them: one group per mode, one mesh per handle name. */
type GizmoLike = THREE.Object3D & { isTransformControlsGizmo: true; mode: string; picker: Record<string, THREE.Object3D> }

function findGizmo(scene: THREE.Scene): GizmoLike | undefined {
  let found: GizmoLike | undefined
  scene.traverse((o) => {
    if ((o as Partial<GizmoLike>).isTransformControlsGizmo) found = o as GizmoLike
  })
  return found
}

/**
 * Test-only: with `?e2e` in the URL, exposes where a node's origin is on the page, and where a gizmo
 * handle can be grabbed, so browser tests can aim real pointer drags. Exposes nothing without the parameter.
 */
export function E2EHook() {
  const camera = useThree((s) => s.camera)
  const canvas = useThree((s) => s.gl.domElement)
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  const cache = useAssetCache()
  const frames = useRef(0)
  useFrame(() => {
    frames.current++
  })
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('e2e')) return
    const rect = () => canvas.getBoundingClientRect()
    const toScreen = (world: THREE.Vector3): Point => {
      const v = world.clone().project(camera)
      const r = rect()
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
    }
    let meter: Meter | null | undefined
    const hook = {
      /** The renderer's live GPU resource counts. */
      rendererMemory(): { geometries: number; textures: number } {
        const { geometries, textures } = gl.info.memory
        return { geometries, textures }
      },
      cacheStats(): { models: number; references: number } {
        return cache?.stats() ?? { models: 0, references: 0 }
      },
      environmentStats(): { environments: number; references: number } {
        return cache?.environmentStats() ?? { environments: 0, references: 0 }
      },
      /** The scene's current image-based lighting and background, as the renderer has them. */
      sceneEnvironment(): {
        hasEnvironment: boolean
        environmentId: string | null
        environmentSize: { width: number; height: number } | null
        hasTextureBackground: boolean
        environmentIntensity: number
        backgroundIntensity: number
      } {
        const image = scene.environment?.image as { width?: number; height?: number } | undefined
        return {
          hasEnvironment: scene.environment !== null,
          environmentId: scene.environment?.uuid ?? null,
          environmentSize: image?.width && image.height ? { width: image.width, height: image.height } : null,
          hasTextureBackground: scene.background !== null && (scene.background as THREE.Texture).isTexture === true,
          environmentIntensity: scene.environmentIntensity,
          backgroundIntensity: scene.backgroundIntensity,
        }
      },
      /**
       * The linear scene luminance (Rec. 709, nits) at a page point, before exposure and tone mapping, from a float-target
       * render without helpers, gizmo and grid. Null when float render targets are unavailable.
       */
      luminanceAt(p: Point): number | null {
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        const frame = meter.capture(scene, camera)
        const r = rect()
        return frame.luminanceAt(((p.x - r.left) / r.width) * frame.width, ((p.y - r.top) / r.height) * frame.height)
      },
      /**
       * Like `luminanceAt`, at a node's origin, located with the camera the frame was rendered with, so a canvas that is
       * still resizing cannot put the reading off the node.
       */
      luminanceOfNode(nodeId: string): number | null {
        const object = getObject(nodeId)
        if (!object) return null
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const ndc = object.getWorldPosition(new THREE.Vector3()).project(camera)
        const frame = meter.capture(scene, camera)
        return frame.luminanceAt(((ndc.x + 1) / 2) * frame.width, ((1 - ndc.y) / 2) * frame.height)
      },
      /**
       * The mean linear luminance of the whole view, read at the full drawing-buffer resolution through the same float-target render as
       * `luminanceAt` (no helpers, plain-colour background left out). Null when float render targets are unavailable.
       */
      frameAverage(): number | null {
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        return meter.capture(scene, camera).averageLuminance()
      },
      /** Whether this renderer can render to float targets, which every luminance reading (and Auto) needs. */
      floatRenderTargets(): boolean {
        return floatTargetsSupported(gl)
      },
      /** How many frames the viewport has rendered: it renders on demand, so an idle scene does not advance it. */
      frameCount(): number {
        return frames.current
      },
      /** Where a world point is on the page. */
      screenPointAt(world: { x: number; y: number; z: number }): Point {
        camera.updateMatrixWorld()
        return toScreen(new THREE.Vector3(world.x, world.y, world.z))
      },
      /** Shadow bookkeeping: how often the shadow cameras were refitted, and whether the renderer redraws the maps every frame. */
      shadowStats(): { fits: number; autoUpdate: boolean; enabled: boolean } {
        return { fits: shadowFitCount(), autoUpdate: gl.shadowMap.autoUpdate, enabled: gl.shadowMap.enabled }
      },
      /** Like `luminanceAt`, at a world point, located with the camera the frame was rendered with (a resizing canvas cannot move it). */
      luminanceAtWorld(world: { x: number; y: number; z: number }): number | null {
        if (meter === undefined) meter = createMeter(gl)
        if (!meter) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const ndc = new THREE.Vector3(world.x, world.y, world.z).project(camera)
        const frame = meter.capture(scene, camera)
        return frame.luminanceAt(((ndc.x + 1) / 2) * frame.width, ((1 - ndc.y) / 2) * frame.height)
      },
      screenPointOf(nodeId: string): Point | null {
        const object = getObject(nodeId)
        if (!object) return null
        camera.updateMatrixWorld()
        return toScreen(object.getWorldPosition(new THREE.Vector3()))
      },
      /**
       * A page point where the gizmo would pick `handle` (for example 'Y' or 'X') in its current mode, found the
       * way the gizmo picks: the first visible pick mesh under the pointer. Searches outward from the node's origin.
       */
      gizmoHandlePoint(nodeId: string, handle: string): Point | null {
        const object = getObject(nodeId)
        const gizmo = findGizmo(scene)
        const picker = gizmo?.picker[gizmo.mode]
        if (!object || !picker) return null
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const origin = toScreen(object.getWorldPosition(new THREE.Vector3()))
        const r = rect()
        const raycaster = new THREE.Raycaster()
        const hits = (p: Point) => {
          raycaster.setFromCamera(new THREE.Vector2(((p.x - r.left) / r.width) * 2 - 1, -((p.y - r.top) / r.height) * 2 + 1), camera)
          return raycaster.intersectObject(picker, true).find((i) => i.object.visible)?.object.name === handle
        }
        for (let radius = 0; radius <= 400; radius += 3) {
          const steps = Math.max(1, Math.round((2 * Math.PI * radius) / 3))
          for (let i = 0; i < steps; i++) {
            const a = (2 * Math.PI * i) / steps
            const p = { x: origin.x + radius * Math.cos(a), y: origin.y + radius * Math.sin(a) }
            if (hits(p)) return p
          }
        }
        return null
      },
      /** The on-page direction (unit length) in which the node's local `axis` points. */
      screenAxisOf(nodeId: string, axis: 'x' | 'y' | 'z'): Point | null {
        const object = getObject(nodeId)
        if (!object) return null
        camera.updateMatrixWorld()
        object.updateWorldMatrix(true, false)
        const a = toScreen(object.localToWorld(new THREE.Vector3()))
        const unit = new THREE.Vector3()
        unit[axis] = 1 / Math.max(object.scale[axis], 1e-6)
        const b = toScreen(object.localToWorld(unit))
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
        return { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
      },
    }
    ;(window as unknown as { __lightStudioE2E?: typeof hook }).__lightStudioE2E = hook
    return () => {
      delete (window as unknown as { __lightStudioE2E?: typeof hook }).__lightStudioE2E
      meter?.dispose()
    }
  }, [camera, canvas, scene, gl, cache])
  return null
}
