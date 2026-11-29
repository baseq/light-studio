import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cn } from './lib/utils'

/**
 * A menu body under its anchor button, positioned in the viewport (`fixed`) and rendered at the page level (a portal into `document.body`):
 * iPad Safari clips a fixed element to an ancestor that scrolls (the M2 toolbar scrolled sideways), so a menu rendered inside one showed only
 * its first row (seen on an iPad, iOS 18.7; Chromium does not clip). It is placed before the first paint: below the anchor, moved left when
 * it would run off the right edge, and no taller than the space below. It stacks above its backdrop (z-40 over z-30) and below a modal
 * dialog (z-50); while it is open, the wrapper of its own button is lifted to z-35, between the two, so that button stays reachable and toggles
 * the menu closed.
 */
export function Popup({ anchor, className, children }: { anchor: RefObject<HTMLElement | null>; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const button = anchor.current
    const el = ref.current
    if (!button || !el) return
    const r = button.getBoundingClientRect()
    const top = r.bottom + 4
    el.style.top = `${top}px`
    el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8))}px`
    el.style.maxHeight = `${Math.max(120, window.innerHeight - top - 8)}px`
    el.style.visibility = 'visible'
  }, [anchor])
  return createPortal(
    <div ref={ref} style={{ position: 'fixed', top: 0, left: 0, visibility: 'hidden' }} className={cn('z-40 overflow-y-auto rounded-md border border-border bg-popover shadow-md', className)}>
      {children}
    </div>,
    document.body,
  )
}
