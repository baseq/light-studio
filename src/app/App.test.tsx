// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { App } from './App'

// jsdom cannot create a WebGL context.
vi.mock('../engine/Viewport', () => ({ Viewport: () => <div data-testid="viewport" /> }))

it('renders the app name and the viewport', () => {
  render(<App />)
  expect(screen.getByText('Light Studio')).toBeInTheDocument()
  expect(screen.getByTestId('viewport')).toBeInTheDocument()
})
