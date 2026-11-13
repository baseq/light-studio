import { useEffect, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/**
 * Whether the WebGL context of the canvas inside `root` is lost. Context events do not bubble, so they are caught in the capture phase on the
 * wrapper (set up before the canvas exists, so an early loss cannot be missed). A loss is prevented from being final (the context can be
 * restored).
 */
export function useGraphicsPaused(root: RefObject<HTMLElement | null>): boolean {
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const lost = (e: Event) => {
      e.preventDefault()
      setPaused(true)
    }
    // Hidden now, in the event: the frame the restore asks for (every program compiled again, depth of field from scratch) can take seconds
    // on a slow GPU, and if it ran before React's own update the pause would stay on screen over a working view all that time.
    const restored = () => flushSync(() => setPaused(false))
    el.addEventListener('webglcontextlost', lost, true)
    el.addEventListener('webglcontextrestored', restored, true)
    return () => {
      el.removeEventListener('webglcontextlost', lost, true)
      el.removeEventListener('webglcontextrestored', restored, true)
    }
  }, [root])
  return paused
}
