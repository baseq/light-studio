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
