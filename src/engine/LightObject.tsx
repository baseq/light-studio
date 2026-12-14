import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { gelledLightRgb, gelTint, type Gel } from '../core/light/gels'
import { pointCandela, softboxNits, spotCandela } from '../core/light/photometry'
import { degToRad } from '../core/math/snap'
import type { LightNode, LightType } from '../core/schema/types'
import { cappedShadowMapSize } from '../core/view/quality'
import { useEditorStore } from '../store/editorStore'
import { removeDirectLight, setDirectLight } from './diffusion'
import { EDITOR_ONLY } from './metering'
import { cappedPickRaycast, LIGHT_PICK_MAX_M } from './pickRadius'
import { invalidateShadows } from './ShadowFitter'
import { useShadowCasterIds } from './shadowCasters'
import { pointShadowMapSize, SHADOW_BIAS, SHADOW_NORMAL_BIAS } from './shadows'
import { SunLight } from './sunLight'
import { LIT_LAYER } from './views/cineCamera'
import { liveViews } from './views/viewState'
import { useLitSomewhere } from './views/litSomewhere'

let areaLightsReady = false
/** RectAreaLight needs the renderer's uniform library extended once, before the first one is drawn. */
function initAreaLights() {
  if (areaLightsReady) return
  RectAreaLightUniformsLib.init()
  areaLightsReady = true
}

/**
 * Linear working-space colour of a light: luminance 1 at any temperature, so the stated lux or lumens are the photometric output, times its
 * gel's filter, which dims it by what the gel lets through (`gelledLightRgb`). The document keeps an unchanged gel the same object.
 */
function useLightColour(kelvin: number, gel: Gel): THREE.Color {
  return useMemo(() => {
    const c = gelledLightRgb(kelvin, gel)
    return new THREE.Color().setRGB(c.r, c.g, c.b, THREE.LinearSRGBColorSpace)
  }, [kelvin, gel])
}

/** The helper's tint: the gelled colour at full brightness (largest channel 1), which a display can show, so a dark gel's helper is still seen. */
function useTintColour(kelvin: number, gel: Gel): THREE.Color {
  return useMemo(() => {
    const c = gelTint(kelvin, gel)
    return new THREE.Color().setRGB(c.r, c.g, c.b, THREE.LinearSRGBColorSpace)
  }, [kelvin, gel])
}

/** A three.js light that is disposed with its component. It is on the Lit layer only: Lit views see it, the editor view in Layout does not. */
function useThreeLight<T extends THREE.Light>(make: () => T): T {
  const [light] = useState(() => {
    const l = make()
    l.layers.set(LIT_LAYER)
    return l
  })
  useEffect(() => () => light.dispose(), [light])
  return light
}

/**
 * Makes a sun, spot or point light cast a shadow, or not, with a map of `size` pixels. A new size needs a new map: the old one is disposed and
 * dropped so the renderer allocates one of the right size. A light that does not cast holds no map.
 */
function configureShadow(light: THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight, casts: boolean, size: number) {
  const shadow = light.shadow
  light.castShadow = casts
  shadow.bias = SHADOW_BIAS
  shadow.normalBias = SHADOW_NORMAL_BIAS
  if (!casts || shadow.mapSize.x !== size || shadow.mapSize.y !== size) {
    shadow.dispose()
    shadow.map = null
  }
  shadow.mapSize.set(size, size)
}

function useShadow(light: THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight, casts: boolean, size: number) {
  useEffect(() => {
    configureShadow(light, casts, size)
    invalidateShadows()
    return () => invalidateShadows()
  }, [light, casts, size])
}

/**
 * A light's intensity: `base` (its own units), times the share of its output a diffusion frame leaves it (M3 Task 5c-2: see diffusion.ts).
 * Set on the light directly rather than as a prop, so the bounce pass can change the share without a render.
 */
function useIntensity(id: string, light: THREE.Light, base: number) {
  useLayoutEffect(() => {
    setDirectLight(id, light, base)
    return () => removeDirectLight(id, light)
  }, [id, light, base])
}

/** The shadow map size chosen on a light, held to the quality tier's cap (a point light halves it on top: `pointShadowMapSize`). */
function useShadowMapSize(selected: number): number {
  return useEditorStore((s) => cappedShadowMapSize(s.qualityTier, selected))
}

/** A spot aims along the node's local -Z: the target is a child at (0, 0, -1). */
const AIM: [number, number, number] = [0, 0, -1]
/** Directional and spot lights start at (0, 1, 0), like any Object3D's up vector: put them on the node's origin. */
const ORIGIN: [number, number, number] = [0, 0, 0]

const DOWN = new THREE.Vector3(0, -1, 0)

function Sun({ node, colour, casts }: { node: LightNode; colour: THREE.Color; casts: boolean }) {
  const light = useThreeLight(() => new SunLight())
  useShadow(light, casts, useShadowMapSize(node.shadowMapSize))
  // A frame does not dim the sun (it shades only what is under it): see bounce.ts.
  return <primitive object={light} position={ORIGIN} color={colour} intensity={node.intensity} />
}

function Spot({ node, colour, casts }: { node: LightNode; colour: THREE.Color; casts: boolean }) {
  const light = useThreeLight(() => new THREE.SpotLight())
  useShadow(light, casts, useShadowMapSize(node.shadowMapSize))
  useIntensity(node.id, light, spotCandela(node.intensity, node.coneDeg, node.penumbra))
  return (
    <primitive object={light} position={ORIGIN} color={colour} angle={degToRad(node.coneDeg / 2)} penumbra={node.penumbra} decay={2} distance={0}>
      <primitive object={light.target} position={AIM} />
    </primitive>
  )
}

function Point({ node, colour, casts }: { node: LightNode; colour: THREE.Color; casts: boolean }) {
  const light = useThreeLight(() => new THREE.PointLight())
  useShadow(light, casts, pointShadowMapSize(useShadowMapSize(node.shadowMapSize)))
  useIntensity(node.id, light, pointCandela(node.intensity))
  return <primitive object={light} color={colour} decay={2} distance={0} />
}

function Softbox({ node, colour }: { node: LightNode; colour: THREE.Color }) {
  initAreaLights()
  const light = useThreeLight(() => new THREE.RectAreaLight())
  useIntensity(node.id, light, softboxNits(node.intensity, node.width, node.height))
  return <primitive object={light} color={colour} width={node.width} height={node.height} />
}

const BODY_RADIUS = 0.075
/**
 * The tap sphere is found as a finger-sized target: 22 px on screen at the light's distance, between the body and 0.25 m (hit-areas design,
 * rule 1), in the editor view (the plan is drawn in it too).
 */
const lightPickRaycast = cappedPickRaycast(() => liveViews()?.css.editor?.height ?? null)
const BEAM_LENGTH = 1

function circle(radius: number, axis: 'x' | 'y' | 'z', z = 0, segments = 48): THREE.Vector3[] {
  const pts: THREE.Vector3[] = []
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    for (const a of [a0, a1]) {
      const c = Math.cos(a) * radius
      const s = Math.sin(a) * radius
      pts.push(axis === 'z' ? new THREE.Vector3(c, s, z) : axis === 'y' ? new THREE.Vector3(c, 0, s) : new THREE.Vector3(0, c, s))
    }
  }
  return pts
}

const axes = (d: number): [number, number][] => [[d, 0], [-d, 0], [0, d], [0, -d]]
const seg = (...p: number[]) => new THREE.Vector3(p[0], p[1], p[2])

/** Line-segment end points, in the light's local space, outlining its beam; the light points along -Z. */
function outlinePoints(lightType: LightType, coneDeg: number, width: number, height: number): THREE.Vector3[] {
  switch (lightType) {
    case 'sun': {
      // An arrow along -Z with a four-sided head.
      const h = 0.12
      return [seg(0, 0, 0), seg(0, 0, -BEAM_LENGTH), ...axes(h).flatMap(([x, y]) => [seg(x, y, -BEAM_LENGTH + 0.25), seg(0, 0, -BEAM_LENGTH)])]
    }
    case 'spot': {
      // A cone to 1 m: the rim and four edges. The half angle is kept short of 90 degrees so the rim stays finite.
      const r = Math.tan(Math.min(degToRad(coneDeg / 2), degToRad(85))) * BEAM_LENGTH
      return [...circle(r, 'z', -BEAM_LENGTH), ...axes(r).flatMap(([x, y]) => [seg(0, 0, 0), seg(x, y, -BEAM_LENGTH)])]
    }
    case 'point':
      return [...circle(0.5, 'x'), ...circle(0.5, 'y'), ...circle(0.5, 'z')]
    case 'softbox': {
      const w = width / 2
      const h = height / 2
      return [seg(-w, -h, 0), seg(w, -h, 0), seg(w, -h, 0), seg(w, h, 0), seg(w, h, 0), seg(-w, h, 0), seg(-w, h, 0), seg(-w, -h, 0), seg(0, 0, 0), seg(0, 0, -0.3)]
    }
  }
}

const nodeAt = new THREE.Vector3()
const nodeTurn = new THREE.Quaternion()
const nodeScale = new THREE.Vector3()
const towardOrigin = new THREE.Vector3()
const MINUS_Z = new THREE.Vector3(0, 0, -1)

/**
 * Turns the sun's arrow (drawn along local -Z) to point from the node toward the origin, or straight down from the origin, whatever the
 * node's rotation. Called by the renderer just before it draws the arrow, so it follows the node live during a gizmo drag, and costs
 * nothing while no frame is drawn.
 */
function aimSunArrow(this: THREE.Object3D): void {
  const parent = this.parent
  if (!parent) return
  parent.matrixWorld.decompose(nodeAt, nodeTurn, nodeScale)
  if (nodeAt.lengthSq() < 1e-12) towardOrigin.copy(DOWN)
  else towardOrigin.copy(nodeAt).negate().normalize()
  this.quaternion.setFromUnitVectors(MINUS_Z, towardOrigin).premultiply(nodeTurn.invert())
  this.updateMatrixWorld()
}

/** The sun's arrow is turned at draw time, so it is not culled by where it pointed before: it is always drawn. */
const SUN_ARROW = { onBeforeRender: aimSunArrow, frustumCulled: false }

/**
 * What a light looks like in the editor, in both views: a small body, an outline of its beam, and a larger invisible
 * sphere to tap. Unlit, never casts or receives shadows, and left out of metering.
 */
function LightHelper({ node, colour }: { node: LightNode; colour: THREE.Color }) {
  const { lightType, coneDeg, width, height } = node
  const geometry = useMemo(() => new THREE.BufferGeometry().setFromPoints(outlinePoints(lightType, coneDeg, width, height)), [lightType, coneDeg, width, height])
  useEffect(() => () => geometry.dispose(), [geometry])
  const opacity = node.enabled ? 1 : 0.3
  return (
    <group userData={{ [EDITOR_ONLY]: true }}>
      <mesh castShadow={false} receiveShadow={false}>
        <sphereGeometry args={[BODY_RADIUS, 16, 12]} />
        <meshBasicMaterial color={colour} transparent={!node.enabled} opacity={opacity} toneMapped={false} />
      </mesh>
      <lineSegments geometry={geometry} raycast={() => null} castShadow={false} receiveShadow={false} {...(lightType === 'sun' && SUN_ARROW)}>
        <lineBasicMaterial color={colour} transparent={!node.enabled} opacity={opacity} toneMapped={false} />
      </lineSegments>
      <mesh castShadow={false} receiveShadow={false} raycast={lightPickRaycast}>
        <sphereGeometry args={[LIGHT_PICK_MAX_M, 8, 6]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </group>
  )
}

/**
 * A light node: its helper always, and the three.js light only while the node is enabled and visible and some view is Lit (the editor view
 * in Lit view, or the camera view). `node` is already resolved for the active shot.
 */
export function LightObject({ node }: { node: LightNode }) {
  const lit = useLitSomewhere()
  const colour = useLightColour(node.colorKelvin, node.gel)
  const tint = useTintColour(node.colorKelvin, node.gel)
  const casts = useShadowCasterIds().includes(node.id)
  const contributes = lit && node.enabled && node.visible
  return (
    <>
      {contributes && node.lightType === 'sun' && <Sun node={node} colour={colour} casts={casts} />}
      {contributes && node.lightType === 'spot' && <Spot node={node} colour={colour} casts={casts} />}
      {contributes && node.lightType === 'point' && <Point node={node} colour={colour} casts={casts} />}
      {contributes && node.lightType === 'softbox' && <Softbox node={node} colour={colour} />}
      <LightHelper node={node} colour={tint} />
    </>
  )
}
