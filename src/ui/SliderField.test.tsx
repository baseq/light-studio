// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addNode, updateNode } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import type { PropNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { positionToValue, SliderField, valueToPosition } from './SliderField'

const S = () => useDocumentStore.getState()
const prop = { ...createProp('box', 'Box 1'), id: 'p' }
// Any numeric document field will do: the slider is wired to the prop's scale.x.
const setX = (v: number) => S().apply((d) => updateNode(d, null, 'p', { transform: { ...(d.nodes.p as PropNode).transform, scale: { ...(d.nodes.p as PropNode).transform.scale, x: v } } }))
const x = () => (S().doc.nodes.p as PropNode).transform.scale.x

function Harness(props: { scale?: 'linear' | 'log'; min?: number; max?: number; step?: number }) {
  const value = useDocumentStore((s) => (s.doc.nodes.p as PropNode).transform.scale.x)
  return <SliderField label="Size" value={value} min={props.min ?? 0} max={props.max ?? 10} step={props.step ?? 0.5} scale={props.scale} onChange={setX} />
}

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...prop, transform: { ...prop.transform, scale: { x: 1, y: 1, z: 1 } } }))
  S().load(S().doc)
})

const range = () => screen.getByLabelText('Size')
const number = () => screen.getByLabelText('Size value')

it('a drag previews each value and is one undo step', () => {
  render(<Harness />)
  const seen: number[] = []
  const unsub = useDocumentStore.subscribe(() => seen.push(x()))
  act(() => {
    for (const v of ['2', '4', '6']) fireEvent.input(range(), { target: { value: v } })
  })
  expect(seen).toEqual([2, 4, 6]) // each previewed value reached the document while dragging
  expect(number()).toHaveValue('6') // the number field follows the range
  act(() => void fireEvent.change(range(), { target: { value: '6' } }))
  unsub()
  expect(x()).toBe(6)
  S().undo()
  expect(x()).toBe(1)
  expect(S().canUndo).toBe(false) // one entry for the whole drag
  S().redo()
  expect(x()).toBe(6)
})

it('a blur without a change adds no undo step', () => {
  render(<Harness />)
  act(() => void fireEvent.blur(range()))
  expect(S().canUndo).toBe(false)
  act(() => void fireEvent.input(range(), { target: { value: '3' } }))
  act(() => void fireEvent.blur(range()))
  expect(S().canUndo).toBe(true) // a preview that was never committed still ends as one entry
  S().undo()
  expect(S().canUndo).toBe(false)
  expect(x()).toBe(1)
})

it('a change with no input before it still commits one step', () => {
  render(<Harness />)
  act(() => void fireEvent.change(range(), { target: { value: '5' } }))
  expect(x()).toBe(5)
  S().undo()
  expect(x()).toBe(1)
  expect(S().canUndo).toBe(false)
})

it('unmounting during a drag ends the gesture', () => {
  const { unmount } = render(<Harness />)
  act(() => void fireEvent.input(range(), { target: { value: '5' } }))
  unmount()
  setX(7) // a new edit must be its own entry, not part of the unfinished drag
  S().undo()
  expect(x()).toBe(5)
})

it('log scale maps the ends and the middle', () => {
  expect(positionToValue(0, 0.1, 1000)).toBeCloseTo(0.1, 10)
  expect(positionToValue(1, 0.1, 1000)).toBeCloseTo(1000, 6)
  expect(positionToValue(0.5, 0.1, 1000)).toBeCloseTo(10, 8)
  expect(valueToPosition(10, 0.1, 1000)).toBeCloseTo(0.5, 10)
})

it('log scale slider commits the mapped value to 3 significant figures and the number field shows it', () => {
  S().apply((d) => updateNode(d, null, 'p', { transform: { ...(d.nodes.p as PropNode).transform, scale: { x: 1, y: 1, z: 1 } } }))
  render(<Harness scale="log" min={0.1} max={1000} step={0.1} />)
  act(() => void fireEvent.input(range(), { target: { value: '0.5' } }))
  expect(x()).toBe(10)
  act(() => void fireEvent.input(range(), { target: { value: '1' } }))
  expect(x()).toBe(1000)
  act(() => void fireEvent.input(range(), { target: { value: '0.3333' } }))
  expect(x()).toBe(Number(x().toPrecision(3)))
  act(() => void fireEvent.change(range(), { target: { value: '0.3333' } }))
  expect(number()).toHaveValue(String(x()))
})

it('a log scale needs a positive minimum', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(() => render(<SliderField label="L" value={1} min={0} max={10} step={1} scale="log" onChange={() => {}} />)).toThrow(/min > 0/)
  vi.restoreAllMocks()
})

it('typing in the number field commits like the slider, and moves the range', async () => {
  render(<Harness />)
  await userEvent.clear(number())
  await userEvent.type(number(), '7.3{Enter}')
  expect(x()).toBe(7.5) // snapped to step 0.5
  expect(range()).toHaveValue('7.5')
  act(() => S().undo())
  expect(x()).toBe(1)
  expect(range()).toHaveValue('1')
})

it('keeps a value typed into a log slider exactly; only dragged values are rounded', async () => {
  render(<Harness scale="log" min={1} max={100000} step={1} />)
  await userEvent.clear(number())
  await userEvent.type(number(), '12345{Enter}')
  expect(x()).toBe(12345)
  expect(number()).toHaveValue('12345')
  await userEvent.clear(number())
  await userEvent.type(number(), '1.2345{Enter}')
  expect(x()).toBe(1.2345)
  act(() => void fireEvent.input(range(), { target: { value: '0.3333' } }))
  expect(x()).toBe(Number(x().toPrecision(3))) // a drag still rounds
  expect(x()).not.toBe(positionToValue(0.3333, 1, 100000))
})

it('rejects typed values outside the range and keeps the previous one', async () => {
  render(<Harness />)
  await userEvent.clear(number())
  await userEvent.type(number(), '11{Enter}')
  expect(x()).toBe(1)
  expect(number()).toHaveValue('1')
  expect(S().canUndo).toBe(false)
  await userEvent.clear(number())
  await userEvent.type(number(), '-1{Enter}')
  expect(x()).toBe(1)
})

it('snaps a dragged value to the step and clamps it', () => {
  render(<Harness min={0} max={10} step={0.5} />)
  act(() => void fireEvent.input(range(), { target: { value: '2.3' } }))
  expect(Number(x())).toBeCloseTo(2.5, 10)
})

it('the range and the number field are named, the range is at least 44 px tall, and both disable', () => {
  const { rerender } = render(<SliderField label="Size" value={1} min={0} max={10} step={1} onChange={() => {}} />)
  expect(range().className).toContain('h-11')
  rerender(<SliderField label="Size" value={1} min={0} max={10} step={1} disabled onChange={() => {}} />)
  expect(range()).toBeDisabled()
  expect(number()).toBeDisabled()
})

it('shows its label as visible text above the range (final review I3), unless the caller captions it; the accessible names stay', () => {
  const { container, unmount } = render(<Harness />)
  const caption = container.querySelector('[data-slot="slider-caption"]')!
  expect(caption).toHaveTextContent('Size')
  expect(caption).toBeVisible()
  // Above the range: the caption comes first, and the range and the number field keep their own names.
  expect(caption.compareDocumentPosition(range()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(range()).toHaveAccessibleName('Size')
  expect(number()).toHaveAccessibleName('Size value')
  unmount()
  const bare = render(<SliderField label="Size" value={1} min={0} max={10} step={0.5} caption={false} onChange={() => {}} />)
  expect(bare.container.querySelector('[data-slot="slider-caption"]')).toBeNull()
  expect(screen.queryByText('Size')).toBeNull()
  expect(range()).toHaveAccessibleName('Size')
})

it('shows a drag note, from the value the drag began at, only while the drag is open (brightness-in-stops rule 2)', () => {
  function Noted() {
    const value = useDocumentStore((s) => (s.doc.nodes.p as PropNode).transform.scale.x)
    return <SliderField label="Size" value={value} min={0} max={10} step={0.5} onChange={setX} dragNote={(from, now) => `${from} to ${now}`} />
  }
  render(<Noted />)
  const note = () => screen.queryByRole('status', { name: 'Size change' })
  expect(note()).toBeNull()
  act(() => void fireEvent.input(range(), { target: { value: '2' } }))
  expect(note()).toHaveTextContent('1 to 2')
  act(() => void fireEvent.input(range(), { target: { value: '4' } }))
  expect(note()).toHaveTextContent('1 to 4')
  act(() => void fireEvent.change(range(), { target: { value: '4' } }))
  expect(note()).toBeNull()
})

it('a caption-less slider with a drag note keeps working through a drag (review I1)', () => {
  const seen: number[] = []
  function Bare() {
    const value = useDocumentStore((s) => (s.doc.nodes.p as PropNode).transform.scale.x)
    return <SliderField label="Size" value={value} min={0} max={10} step={0.5} caption={false} onChange={(v) => { seen.push(v); setX(v) }} dragNote={(from, now) => `${from} to ${now}`} />
  }
  render(<Bare />)
  act(() => void fireEvent.input(range(), { target: { value: '2' } }))
  act(() => void fireEvent.input(range(), { target: { value: '4' } }))
  expect(seen).toEqual([2, 4])
  expect(screen.getByRole('status', { name: 'Size change' })).toHaveTextContent('1 to 4')
})

it('the slider stays at the top of its row when a note under the number grows the row (old minor E8)', () => {
  render(<SliderField label="Width" value={2} min={0.1} max={10} step={0.1} onChange={vi.fn()} />)
  const row = screen.getByRole('slider', { name: 'Width' }).parentElement!
  expect(row.className).toContain('items-start')
  expect(row.className).not.toContain('items-center')
})
