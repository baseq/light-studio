// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SaveIndicator, type SaveSource, type SaveStatus } from './SaveIndicator'

function fake(initial: SaveStatus) {
  let status = initial
  const listeners = new Set<(s: SaveStatus) => void>()
  const flush = vi.fn(async () => {})
  const autosave: SaveSource = {
    getStatus: () => status,
    subscribe: (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    flush,
  }
  return {
    autosave,
    flush,
    set(s: SaveStatus) {
      status = s
      listeners.forEach((l) => l(s))
    },
  }
}

it.each([
  ['saved', 'Saved'],
  ['dirty', 'Unsaved changes'],
  ['saving', 'Saving…'],
  ['error', 'Not saved'],
] as const)('shows %s as "%s"', (status, text) => {
  render(<SaveIndicator autosave={fake(status).autosave} />)
  expect(screen.getByText(text, { exact: true })).toBeInTheDocument()
})

it('offers Retry only on error, and Retry flushes', async () => {
  const f = fake('saved')
  render(<SaveIndicator autosave={f.autosave} />)
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  act(() => f.set('error'))
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(f.flush).toHaveBeenCalledTimes(1)
  act(() => f.set('saved'))
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
})
