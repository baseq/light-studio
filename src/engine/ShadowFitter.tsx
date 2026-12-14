import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect } from 'react'
import * as THREE from 'three'
import { onlyCameraSettingsChanged } from '../core/scene/cameraSettings'
import { onlyViewerExposureChanged } from '../core/scene/viewerExposure'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { bounceShadowLights, invalidateBounce } from './BounceLights'
import { requestFrame } from './frames'
import { EDITOR_ONLY } from './metering'
import { getObject, SCENE_ROOT_ID, subscribeRegistry } from './objectRegistry'
import { QUALITY_TIERS } from '../core/view/quality'
import { attachPcss, installPcss, setPcssQuality } from './pcss'
import { fitDirectionalShadow, fitSpotShadow } from './shadows'

type ShadowLight = THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight

let dirty = true
let fits = 0

/** How many times the shadow cameras have been refitted: for the browser tests, which check that a still scene is not refitted. */
export function shadowFitCount(): number {
  return fits
}

/**
 * Something that shadows depend on changed (a transform, visibility, a model finishing loading, a light's settings): the shadow cameras
 * are refitted and the shadow maps redrawn on the next frame, once however many changes arrive before it. Bounce light (BounceLights)
 * depends on the same changes, and is computed again before that frame too.
 */
export function invalidateShadows(): void {
  dirty = true
  invalidateBounce()
  requestFrame() // the refit and the redraw happen in the next frame
}

/** The world box of the visible, shadow-casting meshes of props and models, with the shadow-casting lights found on the way. */
export function collectShadowScene(root: THREE.Object3D): { bounds: THREE.Box3; lights: ShadowLight[] } {
  const bounds = new THREE.Box3()
  const lights: ShadowLight[] = []
  const meshBox = new THREE.Box3()
  root.updateWorldMatrix(true, true)
  const visit = (o: THREE.Object3D) => {
    if (!o.visible || o.userData[EDITOR_ONLY] === true) return
    const mesh = o as THREE.Mesh
    if (mesh.isMesh && mesh.castShadow && mesh.geometry) {
      // The mesh's own box: its children are visited (and judged) on their own.
      if (mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox()
      if (mesh.geometry.boundingBox) {
        meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld)
        if (!meshBox.isEmpty()) bounds.union(meshBox)
      }
    }
    const light = o as ShadowLight & { isDirectionalLight?: boolean; isSpotLight?: boolean; isPointLight?: boolean }
    if ((light.isDirectionalLight || light.isSpotLight || light.isPointLight) && light.castShadow) lights.push(light)
    for (const c of o.children) visit(c)
  }
  visit(root)
  return { bounds, lights }
}

/**
 * Keeps the shadow cameras fitted to the scene. Shadow maps are drawn only when something changed (`shadowMap.autoUpdate` is off), so
 * a still scene costs no shadow passes; this component is what asks for a redraw: on a document change (not the viewer exposure alone, nor cameras' lens and exposure settings alone), a
 * gizmo drag, a view or shot change, the lights mounted for a camera's Auto, a model loading, and after a lost WebGL context is restored (the maps are render targets and come back empty).
 */
export function ShadowFitter() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  // Soft shadows (PCSS) for the lights that have a source size: patched in before any material is compiled, filled before every render.
  installPcss()
  const tier = useEditorStore((s) => s.qualityTier)
  useLayoutEffect(() => {
    setPcssQuality(QUALITY_TIERS[tier].pcss)
    requestFrame()
  }, [tier])
  useLayoutEffect(() => attachPcss(scene), [scene])
  useEffect(() => {
    const mark = () => invalidateShadows()
    const unsubscribers = [
      // The viewer's exposure, and cameras' lens and exposure settings, change no shadow (cameras cast none; their helpers are editor-only).
      // A shadow refit asks for an ordinary frame, which would also make the camera view draw again for an exposure change.
      useDocumentStore.subscribe((state, prev) => state.doc !== prev.doc && !onlyViewerExposureChanged(prev.doc, state.doc) && !onlyCameraSettingsChanged(prev.doc, state.doc) && mark()),
      useEditorStore.subscribe(
        (state, prev) =>
          (state.viewMode !== prev.viewMode || state.viewLayout !== prev.viewLayout || state.meterLights !== prev.meterLights || state.activeShotId !== prev.activeShotId) && mark(),
      ),
      subscribeRegistry(mark),
    ]
    gl.domElement.addEventListener('webglcontextrestored', mark)
    mark()
    return () => {
      for (const u of unsubscribers) u()
      gl.domElement.removeEventListener('webglcontextrestored', mark)
    }
  }, [gl])
  useFrame((state) => {
    if (!dirty) return
    dirty = false
    fits++
    const root = getObject(SCENE_ROOT_ID)
    if (root) {
      const { bounds, lights } = collectShadowScene(root)
      for (const l of lights) {
        if (l.type === 'DirectionalLight') fitDirectionalShadow(l as THREE.DirectionalLight, bounds)
        else fitSpotShadow(l as THREE.SpotLight | THREE.PointLight, bounds)
      }
      // The diffusion frames' soft spot lights (BounceLights, which runs before this in the frame) are not under the scene's root.
      for (const l of bounceShadowLights()) fitSpotShadow(l, bounds)
    }
    state.gl.shadowMap.needsUpdate = true
  })
  return null
}
