// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { announce, ANNOUNCE_CLEAR_MS, ANNOUNCE_DELAY_MS, LiveAnnouncer, resetAnnouncer } from './announcer'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  resetAnnouncer()
  vi.useRealTimers()
})

const say = (text: string) => {
  act(() => announce(text))
  act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS))
}

// Old minor E1: a live region that mounts with its text is not read by many screen readers; one that is always there, and changes, is.
describe('LiveAnnouncer', () => {
  it('is on the page, empty and polite, before anything is said; then holds what was said', () => {
    render(<LiveAnnouncer />)
    const region = screen.getByTestId('live-announcer')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent(/^$/)
    say('Box 1 deleted')
    expect(region).toHaveTextContent('Box 1 deleted')
  })
  it('the same words said twice are cleared first, then set again, so they are read twice (E review)', () => {
    render(<LiveAnnouncer />)
    const region = screen.getByTestId('live-announcer')
    say('Kept inside the set')
    act(() => announce('Kept inside the set'))
    expect(region).toHaveTextContent(/^$/)
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS))
    expect(region).toHaveTextContent('Kept inside the set')
  })
  it('empties itself a while after speaking: a swipe through the page later finds no stale message (E review)', () => {
    render(<LiveAnnouncer />)
    const region = screen.getByTestId('live-announcer')
    say('Box 1 deleted')
    act(() => vi.advanceTimersByTime(ANNOUNCE_CLEAR_MS))
    expect(region).toHaveTextContent(/^$/)
  })
  it('the region mounted last speaks (a modal dialog’s own, since VoiceOver hides the page behind it); when it goes, the page’s speaks again (E review)', () => {
    render(<LiveAnnouncer />)
    const dialog = render(<LiveAnnouncer />)
    const [page, inDialog] = screen.getAllByTestId('live-announcer')
    say('Width kept at 50 m')
    expect(inDialog).toHaveTextContent('Width kept at 50 m')
    expect(page).toHaveTextContent(/^$/)
    dialog.unmount()
    say('Box 1 deleted')
    expect(page).toHaveTextContent('Box 1 deleted')
  })
})
