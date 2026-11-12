;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect } from 'react'
import * as THREE from 'three'
import { addAsset, setEnvironment } from '../core/scene/edit'
import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { AssetCacheProvider } from './assets/AssetCacheProvider'
import { noEnvironments } from './assets/cacheFakes'
import { AssetError, createAssetCache, type AssetCache } from './assets/assetCache'
import { makeHdr } from './assets/hdriTestData'
import { useEnvironmentClipped, useEnvironmentStatus, type EnvironmentStatus } from './assets/environmentStatus'
import { Environment } from './Environment'

const S = () => useDocumentStore.getState()

let scene: THREE.Scene | null = null
let status: EnvironmentStatus | null = null
/** Captures the scene, and the environment status as the panel reads it (through the hook). */
function CaptureScene() {
  const three = useThree((s) => s.scene)
  const shown = useEnvironmentStatus()
  useEffect(() => {
    scene = three
  }, [three])
  useEffect(() => {
    status = shown
  }, [shown])
  return null
}
const getEnvironmentStatus = () => status

const texture = new THREE.DataTexture(new Uint16Array(4), 1, 1)
const cache: AssetCache = {
  acquireModel: () => Promise.reject(new Error('no models')),
  releaseModel: () => {},
  stats: () => ({ models: 0, references: 0 }),
  ...noEnvironments,
  acquireEnvironment: () => Promise.resolve({ texture, upIrradiance: 4, clipped: false }),
}

async function mount() {
  return ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={cache}>
      <Environment />
      <CaptureScene />
    </AssetCacheProvider>,
  )
}
const settle = () => ReactThreeTestRenderer.act(async () => {})

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, viewMode: 'lit' })
  S().load(createEmptyScene('t', 0))
})

it('uses the document lux as the intensity of the normalised image, for lighting and for the background (the image up-irradiance is not read)', async () => {
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sky' }, illuminanceLux: 10000, showBackground: true }))
  const r = await mount()
  await settle()
  expect(scene!.environment).toBe(texture)
  expect(scene!.background).toBe(texture)
  expect(scene!.environmentIntensity).toBeCloseTo(10000, 9)
  expect(scene!.backgroundIntensity).toBeCloseTo(10000, 9)
  await ReactThreeTestRenderer.act(async () => S().apply((d) => setEnvironment(d, { illuminanceLux: 400 })))
  expect(scene!.environmentIntensity).toBeCloseTo(400, 9)
  await r.unmount()
})

it('hides the background but keeps the light when showBackground is off', async () => {
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sky' }, illuminanceLux: 10000, showBackground: false }))
  const r = await mount()
  await settle()
  expect(scene!.environment).toBe(texture)
  expect(scene!.background).toBeInstanceOf(THREE.Color)
  await r.unmount()
})

it('turns positive rotation clockwise seen from above: three.js is given the negated angle, for light and background alike', async () => {
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sky' }, illuminanceLux: 100, rotationDeg: 90 }))
  const r = await mount()
  await settle()
  expect(scene!.environmentRotation.y).toBeCloseTo(-Math.PI / 2, 9)
  expect(scene!.backgroundRotation.y).toBeCloseTo(-Math.PI / 2, 9)
  await r.unmount()
})

it('source none has no environment light and a neutral dark grey background', async () => {
  const r = await mount()
  await settle()
  expect(scene!.environment).toBeNull()
  const bg = scene!.background as THREE.Color
  expect(bg).toBeInstanceOf(THREE.Color)
  expect(bg.r).toBeCloseTo(bg.g, 6)
  expect(bg.g).toBeCloseTo(bg.b, 6)
  expect(bg.r).toBeLessThan(0.1)
  await r.unmount()
})

it('Layout view has no environment and the M0 background even with a source', async () => {
  useEditorStore.setState({ viewMode: 'layout' })
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sky' }, illuminanceLux: 10000 }))
  const r = await mount()
  await settle()
  expect(scene!.environment).toBeNull()
  expect((scene!.background as THREE.Color).getHexString()).toBe(new THREE.Color('#1f2328').getHexString())
  await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ viewMode: 'lit' }))
  expect(scene!.environment).toBe(texture)
  await r.unmount()
})

it('reports a missing image as such, lights nothing, and keeps the source in the document', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const missing: AssetCache = { ...cache, acquireEnvironment: () => Promise.reject(new AssetError('missing', 'gone')) }
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sky' }, illuminanceLux: 10000 }))
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={missing}>
      <Environment />
      <CaptureScene />
    </AssetCacheProvider>,
  )
  await settle()
  expect(getEnvironmentStatus()).toBe('missing')
  expect(log).toHaveBeenCalled()
  log.mockRestore()
  expect(scene!.environment).toBeNull()
  expect(S().doc.environment.source).toEqual({ kind: 'builtin', name: 'sky' })
  await r.unmount()
})

it('with a cache whose blob source is not there yet a stored image is loading, not missing, loads when it arrives, and stays when it goes', async () => {
  const ID = 'c'.repeat(64)
  S().apply((d) => {
    addAsset(d, { id: ID, kind: 'hdri', name: 'a.hdr', ext: 'hdr', bytes: 1 })
    setEnvironment(d, { source: { kind: 'asset', assetId: ID }, illuminanceLux: 10000 })
  })
  const hdr = makeHdr(32, 16, () => [4, 4, 4])
  const stable = createAssetCache({ getBlob: null, parseModel: () => Promise.reject(new Error('none')) })
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={stable}>
      <Environment />
      <CaptureScene />
    </AssetCacheProvider>,
  )
  await settle()
  expect(getEnvironmentStatus()).toBe('loading')
  expect(scene!.environment).toBeNull()
  stable.setBlobSource(() => Promise.resolve(new Blob([hdr])))
  await settle()
  await settle()
  expect(getEnvironmentStatus()).toBe('ready')
  const lit = scene!.environment
  expect(lit).not.toBeNull()
  stable.setBlobSource(null) // saving stopped
  await settle()
  expect(getEnvironmentStatus()).toBe('ready')
  expect(scene!.environment).toBe(lit)
  await r.unmount()
})

it('reports an image whose brightest texels were limited, and clears that for one that was not', async () => {
  let clipped = true
  const clipping: AssetCache = { ...cache, acquireEnvironment: () => Promise.resolve({ texture, upIrradiance: 4, clipped }) }
  let seen: boolean | null = null
  function Probe() {
    const clippedNow = useEnvironmentClipped()
    useEffect(() => {
      seen = clippedNow
    }, [clippedNow])
    return null
  }
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sky' }, illuminanceLux: 10000 }))
  const r = await ReactThreeTestRenderer.create(
    <AssetCacheProvider cache={clipping}>
      <Environment />
      <Probe />
    </AssetCacheProvider>,
  )
  await settle()
  expect(seen).toBe(true)
  clipped = false
  await ReactThreeTestRenderer.act(async () => S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'other' } })))
  await settle()
  expect(seen).toBe(false)
  await r.unmount()
})
