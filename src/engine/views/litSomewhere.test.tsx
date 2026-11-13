// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { LitSceneMarker, litSceneMounted, litSomewhere } from './litSomewhere'

beforeEach(() => useEditorStore.setState({ ...EDITOR_DEFAULTS }))

it('the scene lights are wanted in Lit view, with a camera view shown, or while a camera Auto meters', () => {
  expect(litSomewhere({ viewMode: 'layout', viewLayout: 'editor' })).toBe(false)
  expect(litSomewhere({ viewMode: 'lit', viewLayout: 'editor' })).toBe(true)
  expect(litSomewhere({ viewMode: 'layout', viewLayout: 'split' })).toBe(true)
  expect(litSomewhere({ viewMode: 'layout', viewLayout: 'camera' })).toBe(true)
  expect(litSomewhere({ viewMode: 'layout', viewLayout: 'editor', meterLights: true })).toBe(true)
  expect(litSomewhere()).toBe(false)
  useEditorStore.setState({ meterLights: true })
  expect(litSomewhere()).toBe(true)
})

it('the marker says the lights are in the scene exactly while it is mounted', () => {
  expect(litSceneMounted()).toBe(false)
  const { unmount } = render(<LitSceneMarker />)
  expect(litSceneMounted()).toBe(true)
  unmount()
  expect(litSceneMounted()).toBe(false)
})
