// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { ViewLayoutControls } from './ViewLayoutControls'

beforeEach(() => useEditorStore.setState({ ...EDITOR_DEFAULTS }))

const names = ['Editor view', 'Camera view', 'Split view']

it('offers three layouts as pressed buttons, Editor pressed by default, each a 44 px target', () => {
  render(<ViewLayoutControls />)
  for (const n of names) {
    const b = screen.getByRole('button', { name: n })
    expect(b).toHaveAttribute('aria-pressed', n === 'Editor view' ? 'true' : 'false')
    expect(b.className).toContain('min-h-11')
    expect(b.className).toContain('min-w-11')
  }
})

it('switches the layout without touching the document history', async () => {
  render(<ViewLayoutControls />)
  for (const [n, l] of [['Split view', 'split'], ['Camera view', 'camera'], ['Editor view', 'editor']] as const) {
    await userEvent.click(screen.getByRole('button', { name: n }))
    expect(useEditorStore.getState().viewLayout).toBe(l)
    for (const other of names) expect(screen.getByRole('button', { name: other })).toHaveAttribute('aria-pressed', String(other === n))
  }
  expect(useDocumentStore.getState().canUndo).toBe(false)
})

describe('depth of field', () => {
  const toggle = () => screen.getByRole('button', { name: 'Depth of field' })
  beforeEach(() => useEditorStore.setState({ viewLayout: 'split' }))

  it('a pressed toggle named by its visible text, on by default, a 44 px target, that switches it without touching the document history', async () => {
    render(<ViewLayoutControls />)
    expect(toggle()).toHaveTextContent('Depth of field')
    expect(toggle()).not.toHaveAttribute('aria-label')
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(toggle().className).toContain('min-h-11')
    expect(toggle().className).toContain('min-w-11')
    await userEvent.click(toggle())
    expect(useEditorStore.getState().depthOfField).toBe(false)
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle())
    expect(useEditorStore.getState().depthOfField).toBe(true)
    expect(useDocumentStore.getState().canUndo).toBe(false)
  })

  it('without the linear camera view: disabled, with the reason shown as text and as its description', () => {
    useEditorStore.setState({ depthOfFieldUnavailable: true })
    render(<ViewLayoutControls />)
    expect(toggle()).toBeDisabled()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(toggle()).toHaveAccessibleDescription('Not available on this device')
    const reason = screen.getByText('Not available on this device')
    expect(reason).toBeVisible()
    expect(reason.className).not.toContain('sr-only')
  })

  it('"Blur limited" shows while the camera view is shown, depth of field is on and the camera view says so, in a status that stays mounted', () => {
    useEditorStore.setState({ blurLimited: true, viewLayout: 'split' })
    const { rerender } = render(<ViewLayoutControls />)
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Blur limited')
    for (const state of [{ viewLayout: 'editor' as const }, { viewLayout: 'camera' as const, depthOfField: false }, { depthOfField: true, blurLimited: false }]) {
      useEditorStore.setState(state)
      rerender(<ViewLayoutControls />)
      expect(screen.getByRole('status')).toBe(status) // the same element: only its text changes
      expect(status).toHaveTextContent('')
    }
    useEditorStore.setState({ blurLimited: true })
    rerender(<ViewLayoutControls />)
    expect(status).toHaveTextContent('Blur limited')
  })

  it('"Rendering depth of field…" shows while the blurred frame is pending, in the same status, before "Blur limited"', () => {
    useEditorStore.setState({ blurLimited: true, dofPending: true, depthOfField: true, viewLayout: 'camera' })
    const { rerender } = render(<ViewLayoutControls />)
    const status = screen.getByRole('status')
    // Pending: the limit note is about a blurred image not shown yet.
    expect(status).toHaveTextContent('Rendering depth of field…')
    useEditorStore.setState({ dofPending: false })
    rerender(<ViewLayoutControls />)
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('Blur limited')
    useEditorStore.setState({ dofPending: true, blurLimited: false, viewLayout: 'editor' })
    rerender(<ViewLayoutControls />)
    expect(status).toHaveTextContent('')
  })
})

describe('false colour', () => {
  const toggle = () => screen.getByRole('button', { name: 'False colour' })
  beforeEach(() => useEditorStore.setState({ viewLayout: 'split' }))

  it('a pressed toggle named by its visible text, off by default, a 44 px target, next to depth of field, without touching the document history', async () => {
    render(<ViewLayoutControls />)
    expect(toggle()).toHaveTextContent('False colour')
    expect(toggle()).not.toHaveAttribute('aria-label')
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(toggle().className).toContain('min-h-11')
    expect(toggle().className).toContain('min-w-11')
    // Right after "Depth of field".
    expect(screen.getByRole('button', { name: 'Depth of field' }).nextElementSibling).toBe(toggle())
    await userEvent.click(toggle())
    expect(useEditorStore.getState().falseColour).toBe(true)
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(toggle())
    expect(useEditorStore.getState().falseColour).toBe(false)
    expect(useDocumentStore.getState().canUndo).toBe(false)
  })

  it('without the display pass: disabled, with the reason shown as text and as its description', () => {
    useEditorStore.setState({ falseColourUnavailable: true, falseColour: true })
    render(<ViewLayoutControls />)
    expect(toggle()).toBeDisabled()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(toggle()).toHaveAccessibleDescription('Not available on this device')
    expect(screen.getByText('Not available on this device')).toBeVisible()
  })
})

describe('frame-guide overlays', () => {
  beforeEach(() => useEditorStore.setState({ viewLayout: 'camera' }))
  it('action safe, title safe and centre cross: pressed toggles named by their text, off by default, 44 px, each switching its own', async () => {
    render(<ViewLayoutControls />)
    for (const [name, key] of [['Action safe', 'actionSafe'], ['Title safe', 'titleSafe'], ['Centre cross', 'centreCross']] as const) {
      const b = screen.getByRole('button', { name })
      expect(b).toHaveTextContent(name)
      expect(b).toHaveAttribute('aria-pressed', 'false')
      expect(b.className).toContain('min-h-11')
      expect(b.className).toContain('min-w-11')
      await userEvent.click(b)
      expect(useEditorStore.getState()[key]).toBe(true)
      expect(b).toHaveAttribute('aria-pressed', 'true')
    }
    expect(useDocumentStore.getState().canUndo).toBe(false)
  })
})

it('in the editor layout the camera view\'s toggles stay in place but are disabled and not pressed, and come back pressed with a camera view', () => {
  useEditorStore.setState({ viewLayout: 'editor', depthOfField: true, falseColour: true, actionSafe: true, titleSafe: true, centreCross: true })
  const { rerender } = render(<ViewLayoutControls />)
  const names = ['Depth of field', 'False colour', 'Action safe', 'Title safe', 'Centre cross']
  for (const name of names) {
    const b = screen.getByRole('button', { name })
    expect(b).toBeVisible()
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute('aria-pressed', 'false')
  }
  useEditorStore.setState({ viewLayout: 'split' })
  rerender(<ViewLayoutControls />)
  for (const name of names) {
    expect(screen.getByRole('button', { name })).toBeEnabled()
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
  }
})
