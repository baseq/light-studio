// @vitest-environment jsdom
import { act, render } from '@testing-library/react'
import { createCamera } from '../core/schema/factory'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { setEnvironmentStatus } from './assets/environmentStatus'
import { setModelStatus } from './assets/modelStatus'
import { meterCamera, STILL_LOADING, VIEW_CHANGED } from './cameraMeter'
import { requestEditorFrame, takeFrameCause } from './frames'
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
const frameKinds: boolean[] = []

beforeEach(async () => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  reading = 40
  seen.length = 0
  frames = []
  frameKinds.length = 0
  const { litSceneMounted } = await import('./views/litSomewhere')
  setMeterProbe({
    average: (_view, c) => {
      seen.push({ lightsMounted: litSceneMounted(), camera: c })
      return litSceneMounted() ? reading : null
    },
    afterNextFrame: (cb, editorOnly) => {
      frames.push(cb)
      frameKinds.push(editorOnly === true)
    },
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
  setModelStatus('m', { state: 'ready', size: { x: 1, y: 1, z: 1 }, box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } })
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

/** Whether anything marked the camera view to be drawn again since `takeFrameCause()` was last called. */
const cameraMarkedDirty = () => {
  requestEditorFrame()
  return !takeFrameCause()
}

it('with the lights already there (split view) it waits for an editor-only frame and asks for no shadow redraw or camera render', async () => {
  useEditorStore.setState({ viewLayout: 'split' })
  render(<Lights />)
  takeFrameCause()
  expect(await run(meterCamera(() => camera))).toEqual({ kind: 'reading', average: 40 })
  expect(frameKinds).toEqual([true])
  expect(cameraMarkedDirty()).toBe(false)
})

it('with borrowed lights it waits for a full frame and fits the shadows to them', async () => {
  render(<Lights />)
  takeFrameCause()
  expect(await run(meterCamera(() => camera))).toEqual({ kind: 'reading', average: 40 })
  expect(frameKinds).toEqual([false])
  expect(cameraMarkedDirty()).toBe(true)
})

it('when the layout leaves the Lit views during the wait, it borrows the lights and still meters', async () => {
  useEditorStore.setState({ viewLayout: 'split' })
  render(<Lights />)
  setModelStatus('m', { state: 'loading' })
  const p = meterCamera(() => camera)
  await run(new Promise((r) => setTimeout(r, 100)))
  act(() => useEditorStore.setState({ viewLayout: 'editor' }))
  await run(new Promise((r) => setTimeout(r, 100)))
  expect(useEditorStore.getState().meterLights).toBe(true)
  setModelStatus('m', { state: 'ready', size: { x: 1, y: 1, z: 1 }, box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } })
  expect(await run(p)).toEqual({ kind: 'reading', average: 40 })
  expect(seen).toEqual([{ lightsMounted: true, camera }])
  expect(useEditorStore.getState().meterLights).toBe(false)
})

it('when the lights leave between asking for the frame and the frame, it gives up at once and says the view changed', async () => {
  useEditorStore.setState({ viewLayout: 'split' })
  const r = render(<Lights />)
  const p = meterCamera(() => camera)
  await act(async () => {
    await new Promise((res) => setTimeout(res, 40))
  })
  expect(frames.length).toBe(1)
  r.unmount() // the lights go (as a layout change takes them) before the frame comes
  const f = frames.splice(0)
  for (const cb of f) cb()
  expect(await p).toEqual({ kind: 'unavailable', reason: VIEW_CHANGED })
  expect(seen).toEqual([])
})

it('still loading after the wait says so', async () => {
  render(<Lights />)
  setModelStatus('m', { state: 'loading' })
  expect(await run(meterCamera(() => camera, 150))).toEqual({ kind: 'unavailable', reason: STILL_LOADING })
})

it("a model or the sky image finishing loading (or going missing) clears a camera's last reading and note, and asks for no frame", async () => {
  const set = () => useEditorStore.setState({ cameraReading: { cameraId: 'c', stops: 0 }, cameraNote: { cameraId: 'c', text: 'n' } })
  const changes: string[] = []
  const unsubscribe = useEditorStore.subscribe((s, p) => {
    for (const k of Object.keys(s) as (keyof typeof s)[]) if (s[k] !== p[k]) changes.push(k)
  })
  set()
  setModelStatus('m', { state: 'loading' })
  expect(useEditorStore.getState().cameraReading).toBeNull()
  set()
  setModelStatus('m', { state: 'ready', size: { x: 1, y: 1, z: 1 }, box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } })
  expect(useEditorStore.getState().cameraReading).toBeNull()
  set()
  setEnvironmentStatus('loading')
  setEnvironmentStatus('ready')
  expect(useEditorStore.getState().cameraReading).toBeNull()
  expect(useEditorStore.getState().cameraNote).toBeNull()
  // The same status written again is no change.
  set()
  setModelStatus('m', { state: 'ready', size: { x: 1, y: 1, z: 1 }, box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } })
  expect(useEditorStore.getState().cameraReading).not.toBeNull()
  unsubscribe()
  // Only DOM-only keys changed: no frame.
  const { OVERLAY_ONLY_KEYS } = await import('../store/editorStore')
  expect(changes.every((k) => (OVERLAY_ONLY_KEYS as readonly string[]).includes(k))).toBe(true)
})
