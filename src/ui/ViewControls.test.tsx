// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { ViewControls } from './ViewControls'

beforeEach(() => useEditorStore.setState({ ...EDITOR_DEFAULTS }))

it('shows Layout pressed and Clay off by default', () => {
  render(<ViewControls />)
  expect(screen.getByRole('button', { name: 'Layout' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Lit' })).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('button', { name: 'Clay' })).toHaveAttribute('aria-pressed', 'false')
})

it('switches the view and toggles clay without touching the history', async () => {
  render(<ViewControls />)
  await userEvent.click(screen.getByRole('button', { name: 'Lit' }))
  expect(useEditorStore.getState().viewMode).toBe('lit')
  expect(screen.getByRole('button', { name: 'Lit' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Layout' })).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(screen.getByRole('button', { name: 'Clay' }))
  expect(useEditorStore.getState().clay).toBe(true)
  expect(screen.getByRole('button', { name: 'Clay' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'Clay' }))
  expect(useEditorStore.getState().clay).toBe(false)
  expect(useDocumentStore.getState().canUndo).toBe(false)
})
