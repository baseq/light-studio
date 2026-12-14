import { create } from 'zustand'

/** What the page last said, and how many times it has spoken (so the same words said again still change the region). */
const useAnnouncement = create<{ text: string; count: number }>(() => ({ text: '', count: 0 }))

/**
 * Says `text` to screen readers through the page's one live region (old minor E1): a region that mounts with its text in it is not read
 * by many screen readers (VoiceOver among them), one that is always there and changes is.
 */
export function announce(text: string): void {
  useAnnouncement.setState((s) => ({ text, count: s.count + 1 }))
}

/** Clears what was said (tests). */
export function resetAnnouncer(): void {
  useAnnouncement.setState({ text: '', count: 0 })
}

/** The page's live region: always mounted, out of sight, polite. Mounted once, by the stage screen. */
export function LiveAnnouncer() {
  const { text, count } = useAnnouncement()
  // Every other time a no-break space after it: the same words said twice still change the region, so they are read again.
  return (
    <div data-testid="live-announcer" aria-live="polite" aria-atomic="true" className="sr-only">
      {count % 2 === 0 ? text : `${text}\u00a0`}
    </div>
  )
}
