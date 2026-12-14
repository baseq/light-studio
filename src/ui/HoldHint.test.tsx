// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { DARK_PILL_EDGE } from './darkPillEdge'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, HOLD_HINT_KEY, readHoldHintDone, useEditorStore } from '../store/editorStore'
import { HOLD_HINT_TEXT, HoldHint } from './HoldHint'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const hint = () => screen.queryByText(HOLD_HINT_TEXT)
const ring = (fromButton: boolean) => ({ kind: 'add' as const, at: { x: 10, y: 10 }, nodeId: null, floorPoint: null, pointerId: fromButton ? null : 1, ...(fromButton ? { fromButton } : {}) })

beforeEach(() => {
  localStorage.clear()
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
})
afterEach(() => vi.restoreAllMocks())

describe('the hold hint (findable-tools design, rules 4 and 5)', () => {
  it('shows on an empty scene that can be edited, with its exact text', () => {
    render(<HoldHint top={80} />)
    expect(hint()).toBeInTheDocument()
    expect(HOLD_HINT_TEXT).toBe('Tap + to add a set piece · Hold on the floor or an object for more')
  })
  it('has a faint light edge in dark mode (deferred-minors A2)', () => {
    render(<HoldHint top={80} />)
    expect(hint()!.closest('[class*="rounded-full"]')!.className).toContain(DARK_PILL_EDGE)
  })
  it('does not show once the scene has a node, nor in a read-only tab', () => {
    render(<HoldHint top={80} />)
    act(() => S().apply((d) => addNode(d, createProp('box', 'Box 1'))))
    expect(hint()).toBeNull()
    act(() => S().load(createEmptyScene('t', 0)))
    expect(hint()).toBeInTheDocument()
    act(() => S().setReadOnly(true))
    expect(hint()).toBeNull()
  })
  it('closing it hides it and remembers it on this device', () => {
    render(<HoldHint top={80} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close hint' }))
    expect(hint()).toBeNull()
    expect(localStorage.getItem(HOLD_HINT_KEY)).toBe('1')
    expect(readHoldHintDone()).toBe(true)
  })
  it('a ring opened by a hold ends it; one opened by the Add button does not', () => {
    render(<HoldHint top={80} />)
    act(() => E().openRing(ring(true)))
    expect(hint()).toBeInTheDocument()
    act(() => E().openRing(ring(false)))
    expect(hint()).toBeNull()
    expect(localStorage.getItem(HOLD_HINT_KEY)).toBe('1')
  })
  it('stands at the top it is given (below the top bar), and hides while walls are drawn or a drawer is open', () => {
    render(<HoldHint top={130} />)
    expect(screen.getByRole('note')).toHaveStyle({ top: '130px' })
    act(() => E().setWallMode(true))
    expect(hint()).toBeNull()
    act(() => {
      E().setWallMode(false)
      useEditorStore.setState({ drawer: 'open' })
    })
    expect(hint()).toBeNull()
    act(() => useEditorStore.setState({ drawer: 'closed' }))
    expect(hint()).toBeInTheDocument()
  })
  it('with storage throwing it still shows, and closes for the session', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readHoldHintDone()).toBe(false)
    render(<HoldHint top={80} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close hint' }))
    expect(hint()).toBeNull()
  })
})
