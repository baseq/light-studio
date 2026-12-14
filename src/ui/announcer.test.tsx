// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { announce, LiveAnnouncer, resetAnnouncer } from './announcer'

afterEach(() => resetAnnouncer())

// Old minor E1: a live region that mounts with its text is not read by many screen readers; one that is always there, and changes, is.
describe('LiveAnnouncer', () => {
  it('is on the page, empty and polite, before anything is said; then holds what was said', () => {
    render(<LiveAnnouncer />)
    const region = screen.getByTestId('live-announcer')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent(/^$/)
    act(() => announce('Box 1 deleted'))
    expect(region).toHaveTextContent('Box 1 deleted')
  })
  it('the same words said twice change the region again, so they are read twice', () => {
    render(<LiveAnnouncer />)
    const region = screen.getByTestId('live-announcer')
    act(() => announce('Kept inside the set'))
    const first = region.textContent
    act(() => announce('Kept inside the set'))
    expect(region.textContent).not.toBe(first)
    expect(region.textContent!.trim()).toBe('Kept inside the set')
  })
})
