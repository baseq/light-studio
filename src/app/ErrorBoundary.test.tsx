// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ErrorBoundary } from './ErrorBoundary'

function Boom(): never {
  throw new Error('render failed')
}

afterEach(() => vi.restoreAllMocks())

it('shows a message and a Reload button instead of a blank page, and logs the error', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reload = vi.fn()
  render(
    <ErrorBoundary reload={reload}>
      <Boom />
    </ErrorBoundary>,
  )
  expect(screen.getByText('Something went wrong.')).toBeInTheDocument()
  expect(errors.mock.calls.some((args) => args.some((a) => a instanceof Error && a.message === 'render failed'))).toBe(true)
  await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
  expect(reload).toHaveBeenCalledOnce()
})

it('renders its children when nothing throws', () => {
  render(
    <ErrorBoundary>
      <p>Fine</p>
    </ErrorBoundary>,
  )
  expect(screen.getByText('Fine')).toBeInTheDocument()
})
