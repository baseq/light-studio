;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { gelledLightRgb, gelTint } from '../core/light/gels'
import { kelvinToLightRgb, kelvinToLinearRgb } from '../core/light/kelvin'
import { FRAME_SPOT_SHARE } from '../core/light/bounce'
import { emitterOf, faceAxes } from '../core/light/emitter'
import { SOFTBOX_DEFAULTS, type Softbox } from '../core/light/modifiers/softbox'
import { softboxProxy } from '../core/light/modifiers/softboxProxy'
import { MONO_DEFAULTS } from '../core/light/presets'
import { pointCandela, softboxNits, spotCandela } from '../core/light/photometry'
import { addNode, addShot, setTransform, setVisible, updateNode } from '../core/scene/edit'
import { createEmptyScene, createLight, createProp } from '../core/schema/factory'
import { parseScene } from '../core/schema/parse'
import type { LightNode, LightType } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { PLAN_HIDDEN } from './editorOnly'
import { EDITOR_ONLY, NOT_METERED } from './metering'
import { dropHeight } from './placement'
import { getObject, SCENE_ROOT_ID } from './objectRegistry'
import { SceneNodes } from './SceneNodes'
import { PROXY_SHADOW_FIELD_DEG } from './LightObject'
import { LIT_LAYER } from './views/cineCamera'
import { fitDirectionalShadow, SHADOW_BIAS, SHADOW_NEAR_MIN, SHADOW_NORMAL_BIAS } from './shadows'
import { spotFacePlaneValues, updateAreaLightMasks } from './areaLightMask'

const S = () => useDocumentStore.getState()

function load(type: LightType, patch: Partial<LightNode> = {}) {
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createLight(type, 'L'), ...patch, id: 'L' }))
}

function lightsOf(id = 'L'): THREE.Light[] {
  const found: THREE.Light[] = []
  getObject(id)?.traverse((o) => (o as THREE.Light).isLight && found.push(o as THREE.Light))
  return found
}

const act = ReactThreeTestRenderer.act

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, viewMode: 'lit' })
})

async function litLight(): Promise<THREE.Light> {
  const [light] = lightsOf()
  expect(light).toBeDefined()
  return light as THREE.Light
}

describe('mapping', () => {
  it('maps a spot light', async () => {
    load('spot', { intensity: 1000, coneDeg: 60, penumbra: 0.3 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = (await litLight()) as THREE.SpotLight
    expect(l.type).toBe('SpotLight')
    expect(l.intensity).toBeCloseTo(spotCandela(1000, 60, 0.3), 6)
    expect(l.angle).toBeCloseTo(Math.PI / 6, 6)
    expect(l.penumbra).toBeCloseTo(0.3, 6)
    expect(l.decay).toBe(2)
    expect(l.distance).toBe(0)
    await r.unmount()
  })

  it('maps a point light', async () => {
    load('point', { intensity: 800 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = (await litLight()) as THREE.PointLight
    expect(l.type).toBe('PointLight')
    expect(l.intensity).toBeCloseTo(pointCandela(800), 6)
    expect(l.decay).toBe(2)
    expect(l.distance).toBe(0)
    await r.unmount()
  })

  it('maps a bare monolight as a spot of its reflector', async () => {
    load('mono', { ...MONO_DEFAULTS, modifier: null })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = (await litLight()) as THREE.SpotLight
    expect(l.type).toBe('SpotLight')
    expect(l.intensity).toBeCloseTo(spotCandela(20000, 55, 0.4), 6)
    expect(l.angle).toBeCloseTo((55 / 2) * (Math.PI / 180), 6)
    expect(l.castShadow).toBe(true)
    await r.unmount()
  })

  it('maps a panel', async () => {
    load('panel', { intensity: 3000, width: 0.5, height: 2 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = (await litLight()) as THREE.RectAreaLight
    expect(l.type).toBe('RectAreaLight')
    expect(l.intensity).toBeCloseTo(softboxNits(3000, 0.5, 2), 6)
    expect(l.width).toBe(0.5)
    expect(l.height).toBe(2)
    await r.unmount()
  })

  it('maps a sun to a directional light in lux', async () => {
    load('sun', { intensity: 100000 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = await litLight()
    expect(l.type).toBe('DirectionalLight')
    expect(l.intensity).toBe(100000)
    await r.unmount()
  })

  it('follows edits to the document', async () => {
    load('spot', { intensity: 1000, coneDeg: 60 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { coneDeg: 20, intensity: 4000 })))
    const l = (await litLight()) as THREE.SpotLight
    expect(l.intensity).toBeCloseTo(spotCandela(4000, 20, 0.2), 6)
    expect(l.angle).toBeCloseTo(degToRad(10), 6)
    await r.unmount()
  })
})

const degToRad = (d: number) => (d * Math.PI) / 180

it('uses the luminance-1 kelvin colour as a linear colour', async () => {
  load('point', { colorKelvin: 3200 })
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const l = await litLight()
  const c = kelvinToLightRgb(3200)
  expect(l.color.r).toBeCloseTo(c.r, 6)
  expect(l.color.g).toBeCloseTo(c.g, 6)
  expect(l.color.b).toBeCloseTo(c.b, 6)
  // The stated output is the photometric output: the colour has a luminance of 1.
  expect(0.2126 * l.color.r + 0.7152 * l.color.g + 0.0722 * l.color.b).toBeCloseTo(1, 6)
  await r.unmount()
})

describe('a gel', () => {
  const colourOf = (c: THREE.Color) => ({ r: c.r, g: c.g, b: c.b })
  const close = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => {
    expect(a.r).toBeCloseTo(b.r, 6)
    expect(a.g).toBeCloseTo(b.g, 6)
    expect(a.b).toBeCloseTo(b.b, 6)
  }
  it('Full CTB colours the light by the shifted temperature and dims it by its transmission', async () => {
    load('spot', { colorKelvin: 3200, gel: { kind: 'named', id: 'ctb-full' } })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = await litLight()
    close(colourOf(l.color), gelledLightRgb(3200, { kind: 'named', id: 'ctb-full' }))
    expect(0.2126 * l.color.r + 0.7152 * l.color.g + 0.0722 * l.color.b).toBeCloseTo(0.36, 6)
    expect(l.intensity).toBeCloseTo(spotCandela(1000, 40, 0.2), 6)
    await r.unmount()
  })
  it('a colour gel multiplies the colour; the helper shows the gelled hue at full brightness', async () => {
    load('point', { gel: { kind: 'named', id: 'blue' } })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const l = await litLight()
    close(colourOf(l.color), gelledLightRgb(5600, { kind: 'named', id: 'blue' }))
    const meshes: THREE.Mesh[] = []
    getObject('L')!.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh))
    const body = colourOf((meshes[0]!.material as THREE.MeshBasicMaterial).color)
    close(body, gelTint(5600, { kind: 'named', id: 'blue' }))
    expect(Math.max(body.r, body.g, body.b)).toBeCloseTo(1, 6)
    await r.unmount()
  })
  it('follows a shot override of the gel', async () => {
    load('point')
    S().apply((d) => addShot(d, { id: 'sh', name: 'Shot', notes: '', cameraId: null, overrides: {} }, null))
    S().apply((d) => updateNode(d, 'sh', 'L', { gel: { kind: 'named', id: 'red' } }))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    close(colourOf((await litLight()).color), kelvinToLightRgb(5600))
    await act(async () => useEditorStore.setState({ activeShotId: 'sh' }))
    close(colourOf((await litLight()).color), gelledLightRgb(5600, { kind: 'named', id: 'red' }))
    await r.unmount()
  })
})

describe('contributes nothing', () => {
  const helperKept = () => {
    let helper: THREE.Object3D | undefined
    getObject('L')?.traverse((o) => {
      if (o.userData[EDITOR_ONLY] === true) helper = o
    })
    return helper
  }

  it('when disabled', async () => {
    load('spot', { enabled: false })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(lightsOf()).toEqual([])
    expect(helperKept()).toBeDefined()
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { enabled: true })))
    expect(lightsOf()).toHaveLength(1)
    await r.unmount()
  })

  it('when hidden', async () => {
    load('spot')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(lightsOf()).toHaveLength(1)
    await act(async () => S().apply((d) => setVisible(d, null, 'L', false)))
    expect(lightsOf()).toEqual([])
    expect(helperKept()).toBeDefined()
    await r.unmount()
  })

  it('in Layout view', async () => {
    useEditorStore.setState({ viewMode: 'layout' })
    load('sun')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(lightsOf()).toEqual([])
    expect(helperKept()).toBeDefined()
    await act(async () => useEditorStore.getState().setViewMode('lit'))
    expect(lightsOf()).toHaveLength(1)
    await r.unmount()
  })
})

it.each(['sun', 'spot', 'point', 'panel'] as const)('a %s sits on the node origin', async (type) => {
  load(type)
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  expect((await litLight()).position.toArray()).toEqual([0, 0, 0])
  await r.unmount()
})

it.each(['spot'] as const)('a %s aims along local negative Z', async (type) => {
  load(type, { transform: { position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, scale: { x: 1, y: 1, z: 1 } } })
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const l = lightsOf()[0] as THREE.DirectionalLight
  expect(l.target.parent).toBe(l)
  expect(l.target.position.toArray()).toEqual([0, 0, -1])
  getObject('L')!.updateWorldMatrix(true, true)
  const from = l.getWorldPosition(new THREE.Vector3())
  const to = l.target.getWorldPosition(new THREE.Vector3())
  // A quarter turn about Y takes -Z to -X.
  expect(to.clone().sub(from).toArray().map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([-1, 0, 0])
  await r.unmount()
})

describe('a sun shines from where it is placed toward the origin', () => {
  const at = (x: number, y: number, z: number, rotation = { x: 0, y: 0, z: 0, w: 1 }) => ({ transform: { position: { x, y, z }, rotation, scale: { x: 1, y: 1, z: 1 } } })
  const sun = () => lightsOf()[0] as THREE.DirectionalLight
  /** The direction the sun's light travels in, as the renderer computes it: from the light's world position to its target's. */
  const travel = () => {
    const l = sun()
    getObject('L')!.updateMatrixWorld(true) // what the renderer does at the start of each frame
    return l.target.getWorldPosition(new THREE.Vector3()).sub(l.getWorldPosition(new THREE.Vector3())).normalize()
  }
  const rounded = (v: THREE.Vector3) => v.toArray().map((n) => Math.round(n * 1e6) / 1e6 + 0)
  const tilted = { x: 0.3, y: 0.5, z: -0.1, w: Math.sqrt(1 - 0.09 - 0.25 - 0.01) }

  it('lights along (-0.8, -0.6, 0) from (4, 3, 0), whatever its stored rotation', async () => {
    for (const rotation of [{ x: 0, y: 0, z: 0, w: 1 }, tilted]) {
      load('sun', at(4, 3, 0, rotation))
      const r = await ReactThreeTestRenderer.create(<SceneNodes />)
      expect(rounded(travel())).toEqual([-0.8, -0.6, 0])
      expect(rounded(sun().target.getWorldPosition(new THREE.Vector3()))).toEqual([0, 0, 0])
      await r.unmount()
    }
  })

  it('shines straight down from the origin', async () => {
    load('sun', at(0, 0, 0, tilted))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(rounded(travel())).toEqual([0, -1, 0])
    await r.unmount()
  })

  it('follows its node moved without a document change, as a gizmo drag moves it', async () => {
    load('sun', at(4, 3, 0))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    getObject('L')!.position.set(-3, 4, 0)
    expect(rounded(travel())).toEqual([0.6, -0.8, 0])
    // Its shadow camera is fitted along the same direction.
    fitDirectionalShadow(sun(), new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1)))
    const looks = sun().shadow.camera.getWorldDirection(new THREE.Vector3())
    expect(rounded(looks)).toEqual([0.6, -0.8, 0])
    await r.unmount()
  })

  it('is fitted along its current direction when it leaves the origin between two frames', async () => {
    load('sun', at(0, 0, 0))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    getObject('L')!.updateMatrixWorld(true) // a frame rendered with the sun at the origin: it shines straight down
    // Moved to (4, 3, 0), then the shadow fitter runs before the next frame's render updates the light's world matrix.
    getObject('L')!.position.set(4, 3, 0)
    fitDirectionalShadow(sun(), new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1)))
    expect(rounded(sun().shadow.camera.getWorldDirection(new THREE.Vector3()))).toEqual([-0.8, -0.6, 0])
    expect(rounded(travel())).toEqual([-0.8, -0.6, 0])
    await r.unmount()
  })

  it('points its helper arrow from the node toward the origin, also while the node is moved without a document change', async () => {
    useEditorStore.setState({ viewMode: 'layout' }) // the helper is drawn in both views
    load('sun', at(4, 3, 0, tilted))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    let arrow: THREE.LineSegments | undefined
    getObject('L')!.traverse((o) => (o as THREE.LineSegments).isLineSegments && (arrow = o as THREE.LineSegments))
    expect(arrow).toBeDefined()
    /** The arrow's -Z (the way it points) in the world, after the renderer's call just before drawing it. */
    const pointing = () => {
      getObject('L')!.updateMatrixWorld(true)
      arrow!.onBeforeRender(undefined as never, undefined as never, undefined as never, arrow!.geometry, arrow!.material as THREE.Material, undefined as never)
      const tip = new THREE.Vector3(0, 0, -1).applyMatrix4(arrow!.matrixWorld)
      return tip.sub(new THREE.Vector3().setFromMatrixPosition(arrow!.matrixWorld)).normalize()
    }
    expect(rounded(pointing())).toEqual([-0.8, -0.6, 0])
    getObject('L')!.position.set(0, 0, -2)
    expect(rounded(pointing())).toEqual([0, 0, 1])
    getObject('L')!.position.set(0, 0, 0)
    expect(rounded(pointing())).toEqual([0, -1, 0])
    await r.unmount()
  })
})

it('a shot override changes the rendered intensity', async () => {
  load('point', { intensity: 800 })
  S().apply((d) => {
    addShot(d, { id: 's1', name: 'S', notes: '', cameraId: null, overrides: {} }, null)
    updateNode(d, 's1', 'L', { intensity: 1600 })
  })
  useEditorStore.setState({ activeShotId: 's1' })
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  expect((await litLight()).intensity).toBeCloseTo(pointCandela(1600), 6)
  await act(async () => useEditorStore.setState({ activeShotId: null }))
  expect((await litLight()).intensity).toBeCloseTo(pointCandela(800), 6)
  await r.unmount()
})

describe('helper', () => {
  it.each(['sun', 'spot', 'point', 'panel'] as const)('a %s helper is unlit, casts and receives no shadow, and is tinted', async (type) => {
    useEditorStore.setState({ viewMode: 'layout' })
    load(type, { colorKelvin: 3200 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const drawn: THREE.Mesh[] = []
    getObject('L')!.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh || (m as unknown as THREE.Line).isLine) drawn.push(m)
    })
    expect(drawn.length).toBeGreaterThanOrEqual(3)
    for (const m of drawn) {
      expect(m.castShadow).toBe(false)
      expect(m.receiveShadow).toBe(false)
      const mat = m.material as THREE.Material
      expect(['MeshBasicMaterial', 'LineBasicMaterial']).toContain(mat.type)
    }
    const body = drawn[0]!.material as THREE.MeshBasicMaterial
    expect(body.color.r).toBeCloseTo(kelvinToLinearRgb(3200).r, 6)
    await r.unmount()
  })

  it('is dimmed when the light is disabled', async () => {
    load('point', { enabled: false })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const meshes: THREE.Mesh[] = []
    getObject('L')!.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh))
    expect((meshes[0]!.material as THREE.Material).opacity).toBeLessThan(1)
    await r.unmount()
  })

  it('stays finite at the extremes of its size', async () => {
    for (const patch of [{ lightType: 'spot', coneDeg: 160 }, { lightType: 'spot', coneDeg: 2 }, { lightType: 'panel', width: 0.05, height: 0.05 }, { intensity: 0 }] as const) {
      load((('lightType' in patch && patch.lightType) || 'point') as LightType, patch)
      const r = await ReactThreeTestRenderer.create(<SceneNodes />)
      getObject('L')!.traverse((o) => {
        const g = (o as THREE.Line).geometry as THREE.BufferGeometry | undefined
        const pos = g?.getAttribute('position')
        if (pos) expect(Array.from(pos.array).every(Number.isFinite)).toBe(true)
        if ((o as THREE.Light).isLight) expect(Number.isFinite((o as THREE.Light).intensity)).toBe(true)
      })
      await r.unmount()
    }
  })
})

it('keeps its helper when the node moves', async () => {
  load('point')
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const t = { position: { x: 3, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }
  await act(async () => S().apply((d) => setTransform(d, null, 'L', t)))
  expect(getObject('L')!.position.x).toBeCloseTo(3)
  await r.unmount()
})

describe('shadows', () => {
  const addLight = (id: string, type: LightType, patch: Partial<LightNode> = {}) => S().apply((d) => addNode(d, { ...createLight(type, id), ...patch, id }))
  const threeLight = (id: string) => lightsOf(id)[0] as THREE.DirectionalLight | THREE.SpotLight

  it('a sun, spot and point light cast with the node\'s map size, and a panel casts nothing', async () => {
    load('sun', { shadowMapSize: 2048 })
    addLight('S', 'spot', { shadowMapSize: 512 })
    addLight('P', 'point')
    addLight('B', 'panel')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(threeLight('L').castShadow).toBe(true)
    expect(threeLight('L').shadow.mapSize.toArray()).toEqual([2048, 2048])
    expect(threeLight('S').castShadow).toBe(true)
    expect(threeLight('S').shadow.mapSize.toArray()).toEqual([512, 512])
    expect(threeLight('P').castShadow).toBe(true)
    expect(threeLight('P').shadow.mapSize.toArray()).toEqual([512, 512])
    expect(lightsOf('B')[0]!.castShadow).toBe(false)
    expect(threeLight('L').shadow.bias).toBe(SHADOW_BIAS)
    expect(threeLight('L').shadow.normalBias).toBe(SHADOW_NORMAL_BIAS)
    await r.unmount()
  })

  it('a point light uses half the selected size per cube face, at most 1024', async () => {
    load('point', { shadowMapSize: 4096 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(threeLight('L').shadow.mapSize.toArray()).toEqual([1024, 1024])
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { shadowMapSize: 1024 })))
    expect(threeLight('L').shadow.mapSize.toArray()).toEqual([512, 512])
    await r.unmount()
  })

  it('the quality tier caps the map: 4096 is 4096 at High, 2048 at Medium, 1024 at Low; a point light halves the capped size; a change of tier makes a new map', async () => {
    load('sun', { shadowMapSize: 4096 })
    addLight('P', 'point', { shadowMapSize: 4096 })
    addLight('S', 'spot', { shadowMapSize: 512 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const size = () => [threeLight('L'), threeLight('P'), threeLight('S')].map((l) => l.shadow.mapSize.x)
    expect(size()).toEqual([4096, 1024, 512])
    const old = new THREE.WebGLRenderTarget(4096, 4096)
    const disposed = vi.fn()
    old.addEventListener('dispose', disposed)
    threeLight('L').shadow.map = old
    await act(async () => useEditorStore.setState({ qualityTier: 'medium' }))
    expect(size()).toEqual([2048, 1024, 512])
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(threeLight('L').shadow.map).toBeNull()
    await act(async () => useEditorStore.setState({ qualityTier: 'low' }))
    expect(size()).toEqual([1024, 512, 512])
    await act(async () => useEditorStore.setState({ qualityTier: 'high' }))
    expect(size()).toEqual([4096, 1024, 512])
    await r.unmount()
  })

  it('a light with Cast shadows off does not cast', async () => {
    load('spot', { castShadow: false })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(threeLight('L').castShadow).toBe(false)
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { castShadow: true })))
    expect(threeLight('L').castShadow).toBe(true)
    await r.unmount()
  })

  it('only the first four casting lights in document order cast; the document is not changed', async () => {
    load('spot')
    for (const id of ['b', 'c', 'd', 'e']) addLight(id, 'spot')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(['L', 'b', 'c', 'd', 'e'].map((id) => threeLight(id).castShadow)).toEqual([true, true, true, true, false])
    expect((S().doc.nodes.e as LightNode).castShadow).toBe(true)
    // Another light stops casting, and the fifth takes its place.
    await act(async () => S().apply((d) => updateNode(d, null, 'b', { castShadow: false })))
    expect(['L', 'b', 'c', 'd', 'e'].map((id) => threeLight(id).castShadow)).toEqual([true, false, true, true, true])
    await r.unmount()
  })

  it('a disabled light does not take one of the four', async () => {
    load('spot', { enabled: false })
    for (const id of ['b', 'c', 'd', 'e']) addLight(id, 'spot')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(['b', 'c', 'd', 'e'].map((id) => threeLight(id).castShadow)).toEqual([true, true, true, true])
    await r.unmount()
  })

  it('a new map size disposes the old shadow map so a new one is allocated', async () => {
    load('spot', { shadowMapSize: 1024 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const light = threeLight('L')
    // Stands in for the map the renderer allocated on the first frame.
    const old = new THREE.WebGLRenderTarget(1024, 1024)
    const disposed = vi.fn()
    old.addEventListener('dispose', disposed)
    light.shadow.map = old
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { shadowMapSize: 4096 })))
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(light.shadow.map).toBeNull()
    expect(light.shadow.mapSize.toArray()).toEqual([4096, 4096])
    await r.unmount()
  })

  it('keeps its map when something else changes', async () => {
    load('spot')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const light = threeLight('L')
    const map = new THREE.WebGLRenderTarget(1024, 1024)
    light.shadow.map = map
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { intensity: 500 })))
    expect(light.shadow.map).toBe(map)
    await r.unmount()
  })

  it('props cast and receive per their node', async () => {
    S().load(createEmptyScene('t', 0))
    S().apply((d) => addNode(d, { ...createProp('box', 'P'), id: 'P', castShadow: false, receiveShadow: true }))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    let mesh: THREE.Mesh | undefined
    getObject('P')!.traverse((o) => (o as THREE.Mesh).isMesh && (mesh = o as THREE.Mesh))
    expect(mesh?.castShadow).toBe(false)
    expect(mesh?.receiveShadow).toBe(true)
    await r.unmount()
  })
})

/** A 1 m box 3 m up, added to the scene root: dropped, it should fall to the floor, not onto a helper. */
function droppedBox(): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  m.position.set(0, 3, 0)
  getObject(SCENE_ROOT_ID)!.add(m)
  return m
}

it('a box dropped over a light falls past its helper to the floor', async () => {
  load('point', { transform: { position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const box = droppedBox()
  expect(dropHeight(box, getObject(SCENE_ROOT_ID)!)).toBeCloseTo(-2.5, 9)
  await r.unmount()
})

describe('a soft-boxed lamp', () => {
  const boxed = (box: Partial<Softbox> = {}, patch: Partial<LightNode> = {}) => load('mono', { ...MONO_DEFAULTS, modifier: { ...SOFTBOX_DEFAULTS, ...box }, ...patch })
  const node = () => S().doc.nodes.L as LightNode
  const faceOf = () => {
    const e = emitterOf(node())
    if (e.kind !== 'area') throw new Error('not an area')
    return e
  }
  const ofType = <T extends THREE.Light>(type: string) => lightsOf().filter((l) => l.type === type) as T[]
  const named = (name: string) => {
    let found: THREE.Object3D | undefined
    getObject('L')!.traverse((o) => o.name === name && (found = o))
    return found
  }

  it('a soft-boxed monolight renders a rect area light of the face, rolled by the box', async () => {
    boxed({ shape: 'strip', widthCm: 30, heightCm: 120, rollDeg: 30 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const [rect] = ofType<THREE.RectAreaLight>('RectAreaLight')
    const e = faceOf()
    expect(rect).toBeDefined()
    expect(rect!.width).toBeCloseTo(e.widthM, 9)
    expect(rect!.height).toBeCloseTo(e.heightM, 9)
    // The lamp is unturned (it shines along -Z, level): the face is rolled by rollRad about the lamp's -Z (three.js turns about +Z).
    getObject('L')!.updateMatrixWorld(true)
    const turn = new THREE.Euler().setFromQuaternion(rect!.getWorldQuaternion(new THREE.Quaternion()))
    expect(turn.x).toBeCloseTo(0, 9)
    expect(turn.y).toBeCloseTo(0, 9)
    expect(turn.z).toBeCloseTo(-e.rollRad, 9)
    expect(rect!.intensity).toBeCloseTo(e.nits * (1 - FRAME_SPOT_SHARE), 6)
    // No spot of the lamp's own cone: the only spot is the shadow proxy.
    expect(ofType<THREE.SpotLight>('SpotLight').every((s) => s.intensity === softboxProxy(e).candela)).toBe(true)
    await r.unmount()
  })

  it("its face turns with the lamp: its width axis is the meter's (the lamp's +X, rolled by the box) for a gizmo-rolled lamp", async () => {
    // Aimed down and across, and the node itself turned 0.7 rad about its axis (a lamp rolled with the gizmo): the face turns with it.
    const dir = new THREE.Vector3(1, -1, -2).normalize()
    const aim = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, new THREE.Vector3(0, 1, 0)))
    const q = aim.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.7))
    boxed({ shape: 'strip', widthCm: 30, heightCm: 120, rollDeg: 50 }, { transform: { position: { x: 1, y: 2, z: 3 }, rotation: { x: q.x, y: q.y, z: q.z, w: q.w }, scale: { x: 1, y: 1, z: 1 } } })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const widthOf = () => {
      getObject('L')!.updateMatrixWorld(true)
      const m = ofType<THREE.RectAreaLight>('RectAreaLight')[0]!.matrixWorld
      return { shines: new THREE.Vector3(0, 0, -1).transformDirection(m), width: new THREE.Vector3(1, 0, 0).transformDirection(m) }
    }
    const nodeX = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    const { shines, width } = widthOf()
    expect(shines.distanceTo(dir)).toBeLessThan(1e-9)
    // The meter's axis: what areaIlluminanceAt takes with the lamp's +X as the pose's xAxis (sign-insensitive).
    const [ax] = faceAxes({ x: dir.x, y: dir.y, z: dir.z }, faceOf().rollRad, { x: nodeX.x, y: nodeX.y, z: nodeX.z })
    expect(Math.abs(width.dot(new THREE.Vector3(ax.x, ax.y, ax.z)))).toBeCloseTo(1, 9)
    // Unrolled, the width axis is the lamp's own +X: rolling the lamp with the gizmo turns the face.
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { modifier: { ...node().modifier!, rollDeg: 0 } })))
    expect(Math.abs(widthOf().width.dot(nodeX))).toBeCloseTo(1, 9)
    // The same lamp not rolled: its face's width axis is level, 0.7 rad from the rolled lamp's.
    await act(async () => S().apply((d) => setTransform(d, null, 'L', { position: { x: 1, y: 2, z: 3 }, rotation: { x: aim.x, y: aim.y, z: aim.z, w: aim.w }, scale: { x: 1, y: 1, z: 1 } })))
    const level = widthOf().width
    expect(level.y).toBeCloseTo(0, 9)
    expect(Math.acos(Math.abs(level.dot(nodeX)))).toBeCloseTo(0.7, 9)
    await r.unmount()
  })

  it('a version 9 soft box that was rolled with the gizmo keeps its width axis in the world', async () => {
    // Laid landscape: turned a quarter about its axis (-Z), so its 1.2 m height runs along the world's X.
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2)
    const d = createEmptyScene('T', 1) as unknown as Record<string, unknown> & { nodes: Record<string, unknown>; nodeOrder: string[] }
    const { modifier, ...v9Light } = { ...createLight('spot', 'S'), id: 'L', lightType: 'softbox', width: 0.9, height: 1.2, intensity: 15000, castShadow: false, transform: { position: { x: 0, y: 2, z: 0 }, rotation: { x: turn.x, y: turn.y, z: turn.z, w: turn.w }, scale: { x: 1, y: 1, z: 1 } } } as unknown as LightNode & Record<string, unknown>
    void modifier
    d.nodes.L = v9Light
    d.nodeOrder.push('L')
    const opened = parseScene(JSON.stringify({ ...d, version: 9 }))
    if (!opened.ok) throw new Error(opened.message)
    S().load(opened.doc)
    expect(node().lightType).toBe('mono')
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    getObject('L')!.updateMatrixWorld(true)
    const rect = ofType<THREE.RectAreaLight>('RectAreaLight')[0]!
    // Version 9 drew a 0.9 m wide rect light along the node's +X: the world's Y here. It still is.
    const width = new THREE.Vector3(1, 0, 0).transformDirection(rect.matrixWorld)
    expect(Math.abs(width.y)).toBeCloseTo(1, 9)
    expect(rect.width).toBeLessThan(rect.height)
    await r.unmount()
  })

  it('a casting soft-boxed lamp also has a hidden shadow spot behind the face', async () => {
    boxed({}, { castShadow: true, shadowMapSize: 1024 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const spots = ofType<THREE.SpotLight>('SpotLight')
    expect(spots).toHaveLength(1)
    const proxy = spots[0]!
    const p = softboxProxy(faceOf())
    expect(proxy.castShadow).toBe(true)
    expect(proxy.shadow.mapSize.toArray()).toEqual([1024, 1024])
    expect(proxy.position.z).toBeCloseTo(p.offsetBehindM, 9)
    expect(proxy.position.z).toBeGreaterThan(0)
    expect(proxy.position.z).toBeLessThanOrEqual(0.02)
    expect(proxy.intensity).toBeCloseTo(p.candela, 6)
    // A diffused box: a spot of the whole half space, fading over all of it; its shadow camera covers 120° of it.
    expect(proxy.angle).toBeCloseTo(Math.PI / 2, 9)
    expect(proxy.penumbra).toBe(1)
    expect(proxy.shadow.focus * 2 * proxy.angle * (180 / Math.PI)).toBeCloseTo(PROXY_SHADOW_FIELD_DEG, 9)
    // It shines the way the face does.
    getObject('L')!.updateMatrixWorld(true)
    const from = proxy.getWorldPosition(new THREE.Vector3())
    expect(proxy.target.getWorldPosition(new THREE.Vector3()).sub(from).normalize().z).toBeCloseTo(-1, 9)
    await r.unmount()
  })

  it("a gridded box's proxy stands at its apex, its shadow camera starts at the face, and nothing behind the face takes its light (R16, R18)", async () => {
    boxed({ grid: true, gridDeg: 20 }, { castShadow: true })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const [proxy] = ofType<THREE.SpotLight>('SpotLight')
    const p = softboxProxy(faceOf())
    expect(p.offsetBehindM).toBeGreaterThan(1)
    expect(proxy!.position.z).toBeCloseTo(p.offsetBehindM, 9)
    expect(proxy!.userData[SHADOW_NEAR_MIN]).toBeCloseTo(p.shadowNearM, 9)
    // The face plane, filled for a render: in front of the face lit (positive), between the face and the apex not.
    let scene: THREE.Object3D = getObject('L')!
    while (scene.parent) scene = scene.parent
    scene.updateMatrixWorld(true)
    const camera = new THREE.PerspectiveCamera()
    camera.layers.enable(LIT_LAYER)
    camera.updateMatrixWorld()
    updateAreaLightMasks(scene, camera)
    const v = spotFacePlaneValues()
    const lamp = getObject('L')!
    const side = (local: [number, number, number]) => {
      const w = lamp.localToWorld(new THREE.Vector3(...local))
      return v[0]! * w.x + v[1]! * w.y + v[2]! * w.z + v[3]!
    }
    expect(side([0, 0, -1])).toBeCloseTo(1, 6)
    expect(side([0, 0, 0.3])).toBeCloseTo(-0.3, 6)
    await r.unmount()
    updateAreaLightMasks(scene, camera)
    expect([...v.slice(0, 4)]).toEqual([0, 0, 0, 1])
  })

  it('a soft-boxed lamp that does not cast has no proxy and the area light carries all the flux', async () => {
    boxed({}, { castShadow: false })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(ofType('SpotLight')).toEqual([])
    expect(ofType<THREE.RectAreaLight>('RectAreaLight')[0]!.intensity).toBeCloseTo(faceOf().nits, 6)
    await r.unmount()
  })

  it('turning the box off renders the bare lamp as a spot of its cone', async () => {
    boxed()
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { modifier: { ...node().modifier!, enabled: false } })))
    expect(ofType('RectAreaLight')).toEqual([])
    const [spot] = ofType<THREE.SpotLight>('SpotLight')
    expect(spot!.angle).toBeCloseTo((55 / 2) * (Math.PI / 180), 9)
    expect(spot!.intensity).toBeCloseTo(spotCandela(20000, 55, 0.4), 6)
    expect(named('softbox-body')).toBeUndefined()
    await r.unmount()
  })

  it('the body is drawn when showBody, and not otherwise', async () => {
    boxed({ showBody: true })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const body = named('softbox-body')
    expect(body).toBeDefined()
    // Also in Layout view (the lamp then gives no light: its face is dark).
    await act(async () => useEditorStore.setState({ viewMode: 'layout' }))
    expect(named('softbox-body')).toBeDefined()
    expect(lightsOf()).toEqual([])
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { modifier: { ...node().modifier!, showBody: false } })))
    expect(named('softbox-body')).toBeUndefined()
    await r.unmount()
  })

  it('the body is seen in both views, casts no shadow, is not metered, and is picked as its lamp', async () => {
    boxed({ showBody: true, depthCm: 45 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const body = named('softbox-body')!
    const meshes: THREE.Mesh[] = []
    body.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh))
    expect(meshes.length).toBeGreaterThan(0)
    expect(body.userData[NOT_METERED]).toBe(true)
    expect(body.userData[PLAN_HIDDEN]).toBe(true)
    for (const m of meshes) {
      expect(m.castShadow).toBe(false)
      expect(m.receiveShadow).toBe(false)
      // On the default layer: seen in both views (the Layout view's camera does not see the Lit layer), and by rays.
      expect(m.layers.mask).toBe(1)
      expect(m.userData[EDITOR_ONLY]).toBeUndefined()
    }
    expect(meshes.map((m) => m.name).sort()).toEqual(['softbox-face', 'softbox-shell'])
    // The body reaches depthCm behind the face (+Z, local), and no further forward than the face.
    const box = new THREE.Box3()
    getObject('L')!.updateMatrixWorld(true)
    for (const m of meshes) box.expandByObject(m)
    expect(box.max.z).toBeCloseTo(0.45, 6)
    expect(box.min.z).toBeCloseTo(0, 6)
    expect(box.max.x - box.min.x).toBeCloseTo(0.9, 6)
    expect(box.max.y - box.min.y).toBeCloseTo(1.2, 6)
    // A ray at the body (not the lamp's own pick sphere) picks the lamp.
    const at = getObject('L')!.getWorldPosition(new THREE.Vector3())
    const ray = new THREE.Raycaster(at.clone().add(new THREE.Vector3(0.4, 0.5, -5)), new THREE.Vector3(0, 0, 1))
    const hit = ray.intersectObject(getObject('L')!, true)[0]
    expect(hit).toBeDefined()
    let o: THREE.Object3D | null = hit!.object
    while (o && typeof o.userData.nodeId !== 'string') o = o.parent
    expect(o?.userData.nodeId).toBe('L')
    await r.unmount()
  })

  it('the front face glows at the face luminance, evenly with full diffusion and with a hot spot without', async () => {
    boxed({ showBody: true })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const front = named('softbox-face') as THREE.Mesh
    expect(front).toBeDefined()
    const mat = front.material as THREE.MeshBasicMaterial
    expect(mat.type).toBe('MeshBasicMaterial')
    const colours = front.geometry.getAttribute('color')
    const weights = Array.from({ length: colours.count }, (_, i) => colours.getX(i))
    expect(Math.max(...weights) - Math.min(...weights)).toBeLessThan(1e-9)
    // Luminance of the colour (luminance 1) x its weight: the face's nits.
    expect(0.2126 * mat.color.r + 0.7152 * mat.color.g + 0.0722 * mat.color.b).toBeCloseTo(faceOf().nits, 3)
    await act(async () => S().apply((d) => updateNode(d, null, 'L', { modifier: { ...node().modifier!, frontDiffusion: false, innerDiffusion: false } })))
    const bare = named('softbox-face') as THREE.Mesh
    const w = bare.geometry.getAttribute('color')
    // Brightest at the centre (the first vertex), dimmest at the rim.
    expect(w.getX(0)).toBeGreaterThan(w.getX(w.count - 1) * 2)
    await r.unmount()
  })

  it('a casting soft-boxed lamp takes one of the four shadow maps', async () => {
    boxed({}, { castShadow: true })
    for (const id of ['b', 'c', 'd', 'e']) S().apply((d) => addNode(d, { ...createLight('spot', id), id }))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(ofType<THREE.SpotLight>('SpotLight')[0]!.castShadow).toBe(true)
    expect(['b', 'c', 'd', 'e'].map((id) => (lightsOf(id)[0] as THREE.SpotLight).castShadow)).toEqual([true, true, true, false])
    await r.unmount()
  })

  it('a panel still renders a rect area light and never casts', async () => {
    load('panel', { intensity: 3000, width: 0.5, height: 2, castShadow: true })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const ls = lightsOf()
    expect(ls.map((l) => l.type)).toEqual(['RectAreaLight'])
    expect(ls[0]!.intensity).toBeCloseTo(softboxNits(3000, 0.5, 2), 6)
    expect(named('softbox-body')).toBeUndefined()
    await r.unmount()
  })
})
