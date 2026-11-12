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

  it('a pressed toggle, on by default, a 44 px target, that switches it without touching the document history', async () => {
    render(<ViewLayoutControls />)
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

  it('without the linear camera view: disabled, described as not available on this device', () => {
    useEditorStore.setState({ depthOfFieldUnavailable: true })
    render(<ViewLayoutControls />)
    expect(toggle()).toBeDisabled()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(toggle()).toHaveAccessibleDescription('Not available on this device')
  })

  it('"Blur limited" shows while the camera view is shown, depth of field is on and the camera view says so', () => {
    useEditorStore.setState({ blurLimited: true, viewLayout: 'split' })
    const { rerender } = render(<ViewLayoutControls />)
    expect(screen.getByRole('status')).toHaveTextContent('Blur limited')
    useEditorStore.setState({ viewLayout: 'editor' })
    rerender(<ViewLayoutControls />)
    expect(screen.queryByText('Blur limited')).toBeNull()
    useEditorStore.setState({ viewLayout: 'camera', depthOfField: false })
    rerender(<ViewLayoutControls />)
    expect(screen.queryByText('Blur limited')).toBeNull()
    useEditorStore.setState({ depthOfField: true, blurLimited: false })
    rerender(<ViewLayoutControls />)
    expect(screen.queryByText('Blur limited')).toBeNull()
  })
})
