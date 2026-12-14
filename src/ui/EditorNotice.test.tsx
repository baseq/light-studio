// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react'
import { DARK_PILL_EDGE } from './darkPillEdge'
import userEvent from '@testing-library/user-event'
import { addNode, setTarget } from '../core/scene/edit'
import { createEmptyScene, createLight } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { deleteSelected, releaseAim } from './actions'
import { EditorNotice, NOTICE_MS } from './EditorNotice'
import { LiveAnnouncer, resetAnnouncer } from './announcer'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createLight('spot', 'Fresnel spot 1'), id: 'l' }))
  S().apply((d) => setTarget(d, null, 'l', { x: 1, y: 1, z: 1 }))
  S().load(S().doc)
})
afterEach(() => {
  vi.useRealTimers()
  resetAnnouncer()
})

describe('EditorNotice (aim-lock design, rule 9)', () => {
  it('shows nothing without a notice', () => {
    render(<EditorNotice />)
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })
  it('shows "<name> is no longer aimed" after Release aim; its Undo brings the aim back and closes it', async () => {
    render(<EditorNotice />)
    act(() => releaseAim('l'))
    const notice = screen.getByRole('status', { name: 'Notice' })
    expect(notice).toHaveTextContent('Fresnel spot 1 is no longer aimed')
    await userEvent.click(screen.getByRole('button', { name: 'Undo: Fresnel spot 1 is no longer aimed' }))
    expect(S().doc.nodes.l).toMatchObject({ target: { x: 1, y: 1, z: 1 } })
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
    expect(E().notice).toBeNull()
  })
  it('has a faint light edge in dark mode, so it shows over the dark plan (deferred-minors A2)', () => {
    render(<EditorNotice />)
    act(() => releaseAim('l'))
    expect(screen.getByRole('status', { name: 'Notice' }).className).toContain(DARK_PILL_EDGE)
  })
  it(`goes by itself after ${NOTICE_MS} ms`, () => {
    vi.useFakeTimers()
    render(<EditorNotice />)
    act(() => releaseAim('l'))
    expect(screen.getByRole('status', { name: 'Notice' })).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(NOTICE_MS + 10))
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })
  it('closes as soon as the document changes another way (the top bar’s Undo, or another edit), so its Undo never undoes the wrong step (final review I1)', () => {
    render(<EditorNotice />)
    act(() => releaseAim('l'))
    expect(screen.getByRole('status', { name: 'Notice' })).toBeInTheDocument()
    act(() => S().undo())
    expect(S().doc.nodes.l).toMatchObject({ target: { x: 1, y: 1, z: 1 } })
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
    act(() => releaseAim('l'))
    expect(screen.getByRole('status', { name: 'Notice' })).toBeInTheDocument()
    act(() => S().apply((d) => addNode(d, { ...createLight('spot', 'Fill'), id: 'f' })))
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })
})

describe('a delete says what it did (UX review m10)', () => {
  it('"<name> deleted" with Undo, which brings it back', async () => {
    render(<EditorNotice />)
    act(() => E().select('l'))
    act(() => deleteSelected())
    expect(S().doc.nodes.l).toBeUndefined()
    const notice = screen.getByRole('status', { name: 'Notice' })
    expect(notice).toHaveTextContent('Fresnel spot 1 deleted')
    await userEvent.click(screen.getByRole('button', { name: 'Undo: Fresnel spot 1 deleted' }))
    expect(S().doc.nodes.l).toBeDefined()
  })

  it('says nothing when nothing was deleted: no selection, or a read-only scene', () => {
    render(<EditorNotice />)
    act(() => deleteSelected())
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
    act(() => E().select('l'))
    act(() => S().setReadOnly(true))
    act(() => deleteSelected())
    expect(S().doc.nodes.l).toBeDefined()
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })
})

describe('the notice is read out (old minor E1)', () => {
  it('its words go to the page’s live region, which was there before it; the pill itself does not announce (no double reading)', async () => {
    render(
      <>
        <LiveAnnouncer />
        <EditorNotice />
      </>,
    )
    act(() => releaseAim('l'))
    await waitFor(() => expect(screen.getByTestId('live-announcer')).toHaveTextContent('Fresnel spot 1 is no longer aimed'))
    expect(screen.getByRole('status', { name: 'Notice' })).toHaveAttribute('aria-live', 'off')
  })
})
