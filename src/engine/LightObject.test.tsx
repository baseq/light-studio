;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { kelvinToLightRgb, kelvinToLinearRgb } from '../core/light/kelvin'
import { pointCandela, softboxNits, spotCandela } from '../core/light/photometry'
import { addNode, addShot, setTransform, setVisible, updateNode } from '../core/scene/edit'
import { createEmptyScene, createLight } from '../core/schema/factory'
import type { LightNode, LightType } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { EDITOR_ONLY } from './metering'
import { getObject } from './objectRegistry'
import { SceneNodes } from './SceneNodes'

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

  it('maps a soft box', async () => {
    load('softbox', { intensity: 3000, width: 0.5, height: 2 })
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

it.each(['sun', 'spot', 'point', 'softbox'] as const)('a %s sits on the node origin', async (type) => {
  load(type)
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  expect((await litLight()).position.toArray()).toEqual([0, 0, 0])
  await r.unmount()
})

it.each(['sun', 'spot'] as const)('a %s aims along local negative Z', async (type) => {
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
  it.each(['sun', 'spot', 'point', 'softbox'] as const)('a %s helper is unlit, casts and receives no shadow, and is tinted', async (type) => {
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
    for (const patch of [{ lightType: 'spot', coneDeg: 160 }, { lightType: 'spot', coneDeg: 2 }, { lightType: 'softbox', width: 0.05, height: 0.05 }, { intensity: 0 }] as const) {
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
