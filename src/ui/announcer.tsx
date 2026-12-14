import { useEffect, useId } from 'react'
import { create } from 'zustand'

/** How long the region stays empty before new words are set (ms): clearing first makes the same words, said again, a change. */
export const ANNOUNCE_DELAY_MS = 100
/** How long words stay in the region after they are set (ms): a swipe through the page later finds no stale message. */
export const ANNOUNCE_CLEAR_MS = 7000

/** The live regions on the page, in the order they mounted (the last one speaks), and what it says. */
const useAnnouncer = create<{ regions: string[]; text: string }>(() => ({ regions: [], text: '' }))

let setTimer: ReturnType<typeof setTimeout> | undefined
let clearTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Says `text` to screen readers through a live region that is always there (old minor E1): one that mounts with its text in it is not
 * read by many screen readers (VoiceOver among them). The region is emptied, then given the words a moment later, so the same words said
 * twice are read twice, and emptied again after `ANNOUNCE_CLEAR_MS`. The region mounted last speaks: a modal dialog has its own, since
 * VoiceOver does not read the page behind it.
 */
export function announce(text: string): void {
  clearTimeout(setTimer)
  clearTimeout(clearTimer)
  useAnnouncer.setState({ text: '' })
  setTimer = setTimeout(() => {
    useAnnouncer.setState({ text })
    clearTimer = setTimeout(() => useAnnouncer.setState({ text: '' }), ANNOUNCE_CLEAR_MS)
  }, ANNOUNCE_DELAY_MS)
}

/** Clears what was said and any words waiting (tests). */
export function resetAnnouncer(): void {
  clearTimeout(setTimer)
  clearTimeout(clearTimer)
  useAnnouncer.setState({ text: '' })
}

/**
 * A live region: always mounted, out of sight, polite. The stage screen mounts the page's; a modal dialog mounts its own, which speaks
 * while it is open.
 */
export function LiveAnnouncer() {
  const id = useId()
  useEffect(() => {
    useAnnouncer.setState((s) => ({ regions: [...s.regions, id] }))
    return () => useAnnouncer.setState((s) => ({ regions: s.regions.filter((r) => r !== id) }))
  }, [id])
  const text = useAnnouncer((s) => (s.regions[s.regions.length - 1] === id ? s.text : ''))
  return (
    <div data-testid="live-announcer" aria-live="polite" aria-atomic="true" className="sr-only">
      {text}
    </div>
  )
}
