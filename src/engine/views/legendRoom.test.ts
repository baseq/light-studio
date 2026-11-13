import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { setFrameInvalidator } from '../frames'
import { legendRoom, setLegendRoom } from './legendRoom'

const ask = vi.fn()
beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  setLegendRoom(null)
  setFrameInvalidator(ask)
  ask.mockClear()
})
afterEach(() => setFrameInvalidator(null))

const room = (strip: number) => ({ strip, side: { width: 230, height: 200 } })

it('a new measurement while false colour is off is kept but draws no frame (the rectangles do not depend on it)', () => {
  useEditorStore.setState({ viewLayout: 'split', falseColour: false })
  setLegendRoom(room(60))
  expect(legendRoom()).toEqual(room(60))
  expect(ask).not.toHaveBeenCalled()
})

it('while false colour is shown in a camera view a change asks for one frame, and the same size again none', () => {
  useEditorStore.setState({ viewLayout: 'split', falseColour: true })
  setLegendRoom(room(60))
  expect(ask).toHaveBeenCalledTimes(1)
  setLegendRoom(room(60))
  expect(ask).toHaveBeenCalledTimes(1)
  setLegendRoom(room(72))
  expect(ask).toHaveBeenCalledTimes(2)
})

it('in the editor layout, or without the display pass, no frame', () => {
  useEditorStore.setState({ viewLayout: 'editor', falseColour: true })
  setLegendRoom(room(60))
  useEditorStore.setState({ viewLayout: 'camera', falseColourUnavailable: true })
  setLegendRoom(room(70))
  expect(ask).not.toHaveBeenCalled()
})
