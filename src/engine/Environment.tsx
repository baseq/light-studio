import { useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { EnvironmentSource } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { useAssetCache } from './assets/AssetCacheProvider'
import { setEnvironmentStatus, type EnvironmentStatus } from './assets/environmentStatus'
import { useEnvironmentImage } from './assets/useEnvironmentImage'
import { setLitEnvironment } from './views/viewLook'

/** Layout view's background (the M0 look). */
const LAYOUT_BACKGROUND = '#1f2328'
/** Lit view's background when there is no image to show: a neutral dark grey. It is a clear colour, so it lights nothing. */
const NEUTRAL_BACKGROUND = '#222222'

const sourceKey = (s: EnvironmentSource): string => (s.kind === 'none' ? 'none' : s.kind === 'builtin' ? `builtin:${s.name}` : `asset:${s.assetId}`)
const sourceOfKey = (key: string): EnvironmentSource =>
  key.startsWith('builtin:') ? { kind: 'builtin', name: key.slice(8) } : key.startsWith('asset:') ? { kind: 'asset', assetId: key.slice(6) } : { kind: 'none' }

/**
 * Owns the scene's background and image-based lighting.
 *
 * Layout view: no environment, the M0 background. Lit view: the document's HDRI lights the scene and, when `showBackground`, is the
 * background. The cached texture is normalised so that its own horizontal illuminance is 1, so both `environmentIntensity` and
 * `backgroundIntensity` are simply `illuminanceLux`: the scene is lit with that many lux on an upward-facing surface.
 * Source `none` (or an image still loading, or one that is missing or failed) leaves no environment light and the neutral dark grey
 * background; a document whose image is missing keeps its reference, and the panel says "Missing file".
 *
 * Rotation: `rotationDeg` turns the sky about the vertical axis; positive is clockwise seen from above, like the sun's azimuth (north is -Z, so
 * 90 degrees moves what was in the north to the east, +X). three.js samples the image with the inverse of the rotation it is given, so
 * its rotation is the negated angle. The texture stays acquired in both views (so switching to Lit view finds it ready).
 */
export function Environment() {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const cache = useAssetCache()
  const lit = useEditorStore((s) => s.viewMode === 'lit')
  const key = useDocumentStore((s) => sourceKey(s.doc.environment.source))
  const lux = useDocumentStore((s) => s.doc.environment.illuminanceLux)
  const rotationDeg = useDocumentStore((s) => s.doc.environment.rotationDeg)
  const showBackground = useDocumentStore((s) => s.doc.environment.showBackground)
  const source = useMemo(() => sourceOfKey(key), [key])
  const state = useEnvironmentImage(cache, source)
  const image = state.status === 'ready' ? state.image : null
  const status: EnvironmentStatus =
    state.status === 'error' ? (state.code === 'missing' ? 'missing' : 'unreadable') : state.status === 'ready' || state.status === 'loading' || state.status === 'none' ? state.status : 'none'
  const clipped = image?.clipped ?? false
  useEffect(() => {
    setEnvironmentStatus(status, clipped)
    return () => setEnvironmentStatus('none')
  }, [status, clipped])

  useEffect(() => {
    const { scene } = get()
    // The Lit look, which the camera view always has (whatever the editor view shows) and the editor view has in Lit view.
    const litLook = image
      ? { environment: image.texture, environmentIntensity: lux, background: showBackground ? image.texture : new THREE.Color(NEUTRAL_BACKGROUND), backgroundIntensity: lux }
      : { environment: null, environmentIntensity: 1, background: new THREE.Color(NEUTRAL_BACKGROUND), backgroundIntensity: 1 }
    setLitEnvironment(litLook)
    if (!lit) {
      scene.environment = null
      scene.background = new THREE.Color(LAYOUT_BACKGROUND)
    } else {
      scene.environment = litLook.environment
      if (image) {
        scene.environmentIntensity = litLook.environmentIntensity
        scene.backgroundIntensity = litLook.backgroundIntensity
      }
      scene.background = litLook.background
    }
    const angle = -THREE.MathUtils.degToRad(rotationDeg)
    scene.environmentRotation.set(0, angle, 0)
    scene.backgroundRotation.set(0, angle, 0)
    invalidate() // set on the scene, not through a prop; a texture that has just finished loading arrives here too
  }, [get, invalidate, lit, image, lux, rotationDeg, showBackground])

  // The image is about to be released (and disposed) by the hook's cleanup: stop the scene using it first.
  useEffect(
    () => () => {
      const { scene } = get()
      scene.environment = null
      scene.background = null
      setLitEnvironment({ environment: null, environmentIntensity: 1, background: new THREE.Color(NEUTRAL_BACKGROUND), backgroundIntensity: 1 })
    },
    [get],
  )
  return null
}
