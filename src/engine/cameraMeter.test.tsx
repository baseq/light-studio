// @vitest-environment jsdom
import { act, render } from '@testing-library/react'
import { createCamera } from '../core/schema/factory'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { setEnvironmentStatus } from './assets/environmentStatus'
import { setModelStatus } from './assets/modelStatus'
import { meterCamera } from './cameraMeter'
import { setMeterProbe } from './metering'
import { LitSceneMarker, useLitSomewhere } from './views/litSomewhere'

/** Mounts the marker while the lights are wanted, as the viewport does. */
function Lights() {
  return useLitSomewhere() ? <LitSceneMarker /> : null
}

const camera = createCamera('C')
let reading: number | null = 40
const seen: { lightsMounted: boolean; camera: unknown }[] = []
let frames: (() => void)[] = []

beforeEach(async () => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  reading = 40
  seen.length = 0
  frames = []
  const { litSceneMounted } = await import('./views/litSomewhere')
  setMeterProbe({
    average: (_view, c) => {
      seen.push({ lightsMounted: litSceneMounted(), camera: c })
      return litSceneMounted() ? reading : null
    },
    afterNextFrame: (cb) => void frames.push(cb),
  })
})
afterEach(() => {
  setMeterProbe(null)
  setModelStatus('m', null)
  setEnvironmentStatus('none')
})

/** Runs the frames asked for so far, until the reading is done. */
async function run<T>(p: Promise<T>): Promise<T> {
  let done = false
  void p.then(() => (done = true))
  for (let i = 0; i < 200 && !done; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
      const f = frames
      frames = []
      for (const cb of f) cb()
    })
  }
  return p
}

it('in the editor layout in Layout view, mounts the lights for the reading, meters the given camera with them, and takes them out again', async () => {
  render(<Lights />)
  const lightsDuring: boolean[] = []
  const unsubscribe = useEditorStore.subscribe((s) => lightsDuring.push(s.meterLights))
  const result = await run(meterCamera(() => camera))
  unsubscribe()
  expect(result).toEqual({ kind: 'reading', average: 40 })
  expect(seen).toEqual([{ lightsMounted: true, camera }])
  expect(lightsDuring[0]).toBe(true)
  expect(useEditorStore.getState().meterLights).toBe(false)
  // The layout and view mode are not touched.
  expect(useEditorStore.getState()).toMatchObject({ viewLayout: 'editor', viewMode: 'layout' })
})

it('in split view the lights are already there: it does not ask for them', async () => {
  useEditorStore.setState({ viewLayout: 'split' })
  render(<Lights />)
  const asked: boolean[] = []
  const unsubscribe = useEditorStore.subscribe((s, p) => s.meterLights !== p.meterLights && asked.push(s.meterLights))
  expect(await run(meterCamera(() => camera))).toEqual({ kind: 'reading', average: 40 })
  unsubscribe()
  expect(asked).toEqual([])
})

it('a null reading (nothing covered or lit) and a zero one are nothing to meter, never a dark reading', async () => {
  render(<Lights />)
  reading = null
  expect(await run(meterCamera(() => camera))).toEqual({ kind: 'nothing' })
  reading = 0
  expect(await run(meterCamera(() => camera))).toEqual({ kind: 'nothing' })
})

it('waits for a model file and the environment image to load before it meters', async () => {
  render(<Lights />)
  setModelStatus('m', { state: 'loading' })
  setEnvironmentStatus('loading')
  const p = meterCamera(() => camera)
  await run(new Promise((r) => setTimeout(r, 300)))
  expect(seen).toEqual([])
  setModelStatus('m', { state: 'ready', size: { x: 1, y: 1, z: 1 } })
  await run(new Promise((r) => setTimeout(r, 100)))
  expect(seen).toEqual([])
  setEnvironmentStatus('ready')
  expect(await run(p)).toEqual({ kind: 'reading', average: 40 })
})

it('gives up (no reading) when the scene is still loading after the wait, and takes the lights out again', async () => {
  render(<Lights />)
  setModelStatus('m', { state: 'loading' })
  const result = await run(meterCamera(() => camera, 200))
  expect(result.kind).toBe('unavailable')
  expect(seen).toEqual([])
  expect(useEditorStore.getState().meterLights).toBe(false)
})

it('two readings at once keep the lights until the last is done', async () => {
  render(<Lights />)
  const a = meterCamera(() => camera)
  const b = meterCamera(() => camera)
  const [ra, rb] = await run(Promise.all([a, b]))
  expect(ra).toEqual({ kind: 'reading', average: 40 })
  expect(rb).toEqual({ kind: 'reading', average: 40 })
  expect(seen.every((s) => s.lightsMounted)).toBe(true)
  expect(useEditorStore.getState().meterLights).toBe(false)
})

it('without a canvas there is no reading', async () => {
  setMeterProbe(null)
  expect((await meterCamera(() => camera)).kind).toBe('unavailable')
})
