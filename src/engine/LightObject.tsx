import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { gelledLightRgb, gelTint, type Gel } from '../core/light/gels'
import { FRAME_SPOT_SHARE } from '../core/light/bounce'
import { emitterOf, type AreaEmitter, type Emitter } from '../core/light/emitter'
import { softboxBeamHalfRad, type Softbox } from '../core/light/modifiers/softbox'
import { softboxProxy } from '../core/light/modifiers/softboxProxy'
import { degToRad } from '../core/math/snap'
import type { LightNode } from '../core/schema/types'
import { cappedShadowMapSize } from '../core/view/quality'
import { useEditorStore } from '../store/editorStore'
import { attachAreaLightMasks, installAreaLightMask, maskOf, setAreaLightMask, setSpotFacePlane } from './areaLightMask'
import { removeDirectLight, setDirectLight } from './diffusion'
import { EDITOR_ONLY } from './metering'
import { setShadowSource } from './pcss'
import { cappedPickRaycast, LIGHT_PICK_MAX_M } from './pickRadius'
import { invalidateShadows } from './ShadowFitter'
import { useShadowCasterIds } from './shadowCasters'
import { pointShadowMapSize, setShadowNearMin, SHADOW_BIAS, SHADOW_NORMAL_BIAS } from './shadows'
import { softboxOutline, SoftboxBody } from './SoftboxBody'
import { SunLight } from './sunLight'
import { LIT_LAYER } from './views/cineCamera'
import { liveViews } from './views/viewState'
import { useLitSomewhere } from './views/litSomewhere'

let areaLightsReady = false
/** RectAreaLight needs the renderer's uniform library extended once, and the soft box's angular mask patched in, before the first one is drawn. */
function initAreaLights() {
  if (areaLightsReady) return
  RectAreaLightUniformsLib.init()
  installAreaLightMask()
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

type SpotEmitter = Extract<Emitter, { kind: 'spot' }>

/** A bare spot or monolight: a spot of its cone (a monolight's reflector). */
function Spot({ node, e, colour, casts }: { node: LightNode; e: SpotEmitter; colour: THREE.Color; casts: boolean }) {
  const light = useThreeLight(() => new THREE.SpotLight())
  useShadow(light, casts, useShadowMapSize(node.shadowMapSize))
  useIntensity(node.id, light, e.candela)
  return (
    <primitive object={light} position={ORIGIN} color={colour} angle={degToRad(e.coneDeg / 2)} penumbra={e.penumbra} decay={2} distance={0}>
      <primitive object={light.target} position={AIM} />
    </primitive>
  )
}

function Point({ node, candela, colour, casts }: { node: LightNode; candela: number; colour: THREE.Color; casts: boolean }) {
  const light = useThreeLight(() => new THREE.PointLight())
  useShadow(light, casts, pointShadowMapSize(useShadowMapSize(node.shadowMapSize)))
  useIntensity(node.id, light, candela)
  return <primitive object={light} color={colour} decay={2} distance={0} />
}

/**
 * An area's rectangle light: the face `e` (width, height, luminance), keeping `1 - share` of its light (the shadow proxy takes `share`). It
 * shines along its parent's -Z; it casts no shadow (three.js's area lights cannot). A soft box's face is shaded with the box's angular
 * profile (its grid, a bare parabolic's narrowing: areaLightMask.ts), less what its shadow proxy spot carries when it has one, so the two
 * together light as the meter reads; a panel's is Lambertian (no mask).
 */
function AreaEmitter({ id, e, colour, share }: { id: string; e: AreaEmitter; colour: THREE.Color; share: number }) {
  initAreaLights()
  const light = useThreeLight(() => new THREE.RectAreaLight())
  const scene = useThree((s) => s.scene)
  useIntensity(id, light, e.nits * (1 - share))
  useLayoutEffect(() => attachAreaLightMasks(scene), [scene])
  // A casting box's proxy spot carries `share` of the face's light; the area light's mask then carries the rest of the profile (R14).
  const mask = useMemo(() => maskOf(e.box, e.box && share > 0 ? softboxProxy(e) : null), [e, share])
  useLayoutEffect(() => {
    setAreaLightMask(light, mask)
    return () => setAreaLightMask(light, null)
  }, [light, mask])
  return <primitive object={light} color={colour} width={e.widthM} height={e.heightM} />
}

/**
 * The widest field (degrees) a proxy's shadow camera covers. three.js gives a spot's shadow camera a field of twice its half-angle times
 * `shadow.focus`; a diffused box's proxy is a spot of the whole half space (180°), which no perspective camera can cover. 120° (the frame
 * spot's) keeps the map's texels at the centre fine enough: shadows are cast within 60° of the box's axis, beyond it not (stated in
 * docs/known-limitations.md).
 */
export const PROXY_SHADOW_FIELD_DEG = 120
const proxyShadowFocus = (coneDeg: number) => Math.min(1, PROXY_SHADOW_FIELD_DEG / Math.max(1e-6, coneDeg))

/**
 * A soft box's hidden shadow spot (`softboxProxy`): behind the face (just behind it, or at a narrowed beam's virtual apex), shining with it
 * in the face's beam, carrying its share of the face's light and casting the lamp's shadow, with the lamp's shadow map size, as soft as the
 * face makes it (PCSS, src/engine/pcss.ts: each of the face's sides along its own axis, measured from the face, narrowed by a grid or a
 * bare parabolic's beam).
 */
function ShadowProxy({ node, e, colour }: { node: LightNode; e: AreaEmitter; colour: THREE.Color }) {
  const light = useThreeLight(() => new THREE.SpotLight())
  const proxy = softboxProxy(e)
  useShadow(light, true, useShadowMapSize(node.shadowMapSize))
  useIntensity(node.id, light, proxy.candela)
  // A spot set back at its beam's apex starts its shadow camera at the face (the shadow fitter keeps it there): see softboxProxy.ts.
  useLayoutEffect(() => {
    setShadowNearMin(light, proxy.shadowNearM)
    invalidateShadows()
  }, [light, proxy.shadowNearM])
  // Its penumbra is the face's: each side's along its own axis (the face's frame is its parent, so its +X is the width axis), measured from
  // the face, `offsetBehindM` ahead of it.
  const beamHalfRad = softboxBeamHalfRad(e.box!)
  useLayoutEffect(() => {
    setShadowSource(light, { widthM: e.widthM, heightM: e.heightM, faceOffsetM: proxy.offsetBehindM, beamHalfRad })
    return () => setShadowSource(light, null)
  }, [light, e.widthM, e.heightM, proxy.offsetBehindM, beamHalfRad])
  // Nothing behind the face takes its light (ruling R18): its face plane is `offsetBehindM` ahead of it.
  const scene = useThree((s) => s.scene)
  useLayoutEffect(() => attachAreaLightMasks(scene), [scene])
  useLayoutEffect(() => {
    setSpotFacePlane(light, proxy.offsetBehindM)
    return () => setSpotFacePlane(light, null)
  }, [light, proxy.offsetBehindM])
  return (
    <primitive object={light} position={[0, 0, proxy.offsetBehindM]} color={colour} angle={degToRad(proxy.coneDeg / 2)} penumbra={proxy.penumbra} decay={2} distance={0} shadow-focus={proxyShadowFocus(proxy.coneDeg)}>
      <primitive object={light.target} position={AIM} />
    </primitive>
  )
}

/**
 * The face's frame: the lamp's own, rolled by the box's `rollRad` about the lamp's -Z (three.js turns about +Z, hence the minus). Its +X is
 * the face's width axis as the meter takes it (emitter.ts `faceAxes` given the lamp's +X), so the face turns with the lamp (a box on a
 * speed ring turns with the head) and the picture and the meter agree for a rolled, non-square face.
 */
function FaceFramed({ rollRad, children }: { rollRad: number; children: ReactNode }) {
  return <group rotation={[0, 0, -rollRad]}>{children}</group>
}

/**
 * A lamp with a soft box on (`e` is its face): in the face's frame, the face's area light, the shadow proxy when the lamp casts (the area
 * light then keeps `1 - FRAME_SPOT_SHARE`), and the box's body when it is shown. `lights` is false when the lamp contributes no light (off,
 * or no view Lit): the body is still there, its face dark.
 */
function BoxedLamp({ node, e, colour, casts, lights }: { node: LightNode; e: AreaEmitter & { box: Softbox }; colour: THREE.Color; casts: boolean; lights: boolean }) {
  return (
    <FaceFramed rollRad={e.rollRad}>
      {lights && <AreaEmitter id={node.id} e={e} colour={colour} share={casts ? FRAME_SPOT_SHARE : 0} />}
      {lights && casts && <ShadowProxy node={node} e={e} colour={colour} />}
      {e.box.showBody && <SoftboxBody box={e.box} colour={colour} nits={lights ? e.nits : 0} />}
    </FaceFramed>
  )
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

/**
 * Line-segment end points, in the light's local space, outlining its beam; the light points along -Z. An area: its rectangle, or a soft box's
 * front opening (drawn in the face's frame), and a short tick along its axis.
 */
function outlinePoints(e: Emitter): THREE.Vector3[] {
  switch (e.kind) {
    case 'sun': {
      // An arrow along -Z with a four-sided head.
      const h = 0.12
      return [seg(0, 0, 0), seg(0, 0, -BEAM_LENGTH), ...axes(h).flatMap(([x, y]) => [seg(x, y, -BEAM_LENGTH + 0.25), seg(0, 0, -BEAM_LENGTH)])]
    }
    case 'spot': {
      // A cone to 1 m: the rim and four edges. The half angle is kept short of 90 degrees so the rim stays finite.
      const r = Math.tan(Math.min(degToRad(e.coneDeg / 2), degToRad(85))) * BEAM_LENGTH
      return [...circle(r, 'z', -BEAM_LENGTH), ...axes(r).flatMap(([x, y]) => [seg(0, 0, 0), seg(x, y, -BEAM_LENGTH)])]
    }
    case 'point':
      return [...circle(0.5, 'x'), ...circle(0.5, 'y'), ...circle(0.5, 'z')]
    case 'area': {
      if (e.box) {
        const rim = softboxOutline(e.box)
        return [...rim.flatMap((p, i) => [seg(p.x, p.y, 0), seg(rim[(i + 1) % rim.length]!.x, rim[(i + 1) % rim.length]!.y, 0)]), seg(0, 0, 0), seg(0, 0, -0.3)]
      }
      const w = e.widthM / 2
      const h = e.heightM / 2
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
function LightHelper({ node, e, colour }: { node: LightNode; e: Emitter; colour: THREE.Color }) {
  const geometry = useMemo(() => new THREE.BufferGeometry().setFromPoints(outlinePoints(e)), [e])
  useEffect(() => () => geometry.dispose(), [geometry])
  const opacity = node.enabled ? 1 : 0.3
  const outline = (
    <lineSegments geometry={geometry} raycast={() => null} castShadow={false} receiveShadow={false} {...(e.kind === 'sun' && SUN_ARROW)}>
      <lineBasicMaterial color={colour} transparent={!node.enabled} opacity={opacity} toneMapped={false} />
    </lineSegments>
  )
  return (
    <group userData={{ [EDITOR_ONLY]: true }}>
      <mesh castShadow={false} receiveShadow={false}>
        <sphereGeometry args={[BODY_RADIUS, 16, 12]} />
        <meshBasicMaterial color={colour} transparent={!node.enabled} opacity={opacity} toneMapped={false} />
      </mesh>
      {e.kind === 'area' && e.box ? <FaceFramed rollRad={e.rollRad}>{outline}</FaceFramed> : outline}
      <mesh castShadow={false} receiveShadow={false} raycast={lightPickRaycast}>
        <sphereGeometry args={[LIGHT_PICK_MAX_M, 8, 6]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </group>
  )
}

/**
 * A light node, rendered by its emitter (`emitterOf`): its helper always, and the three.js light only while the node is enabled and visible
 * and some view is Lit (the editor view in Lit view, or the camera view). A sun is a directional light, a bulb a point light, a bare spot or
 * monolight a spot of its cone, a panel a rect area light, and a lamp with a soft box on its box (`BoxedLamp`). `node` is already resolved
 * for the active shot.
 */
export function LightObject({ node }: { node: LightNode }) {
  const lit = useLitSomewhere()
  const colour = useLightColour(node.colorKelvin, node.gel)
  const tint = useTintColour(node.colorKelvin, node.gel)
  const casts = useShadowCasterIds().includes(node.id)
  const contributes = lit && node.enabled && node.visible
  const { lightType, intensity, coneDeg, penumbra, width, height, modifier } = node
  const e = useMemo(() => emitterOf({ lightType, intensity, coneDeg, penumbra, width, height, modifier }), [lightType, intensity, coneDeg, penumbra, width, height, modifier])
  return (
    <>
      {contributes && e.kind === 'sun' && <Sun node={node} colour={colour} casts={casts} />}
      {contributes && e.kind === 'spot' && <Spot node={node} e={e} colour={colour} casts={casts} />}
      {contributes && e.kind === 'point' && <Point node={node} candela={e.candela} colour={colour} casts={casts} />}
      {contributes && e.kind === 'area' && !e.box && <AreaEmitter id={node.id} e={e} colour={colour} share={0} />}
      {e.kind === 'area' && e.box && <BoxedLamp node={node} e={{ ...e, box: e.box }} colour={colour} casts={casts} lights={contributes} />}
      <LightHelper node={node} e={e} colour={tint} />
    </>
  )
}
