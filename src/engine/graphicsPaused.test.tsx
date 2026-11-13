// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { useGraphicsPaused } from './graphicsPaused'

function Host() {
  const ref = useRef<HTMLDivElement>(null)
  const paused = useGraphicsPaused(ref)
  return (
    <div ref={ref}>
      <canvas data-testid="canvas" />
      {paused && <p>Graphics paused</p>}
    </div>
  )
}

it('a lost context shows the pause (and keeps the context restorable); a restored one hides it at once, before any frame can run', () => {
  render(<Host />)
  const canvas = screen.getByTestId('canvas')
  const lost = new Event('webglcontextlost', { cancelable: true })
  act(() => void canvas.dispatchEvent(lost))
  expect(lost.defaultPrevented).toBe(true)
  expect(screen.getByText('Graphics paused')).toBeTruthy()
  // Outside act: nothing flushes React's work for us. The first frame after a restore (every program compiled again) can take seconds; the
  // pause must already be gone from the page when it starts.
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  expect(screen.queryByText('Graphics paused')).toBeNull()
})
