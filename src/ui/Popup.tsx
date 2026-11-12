import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { cn } from './lib/utils'

/**
 * A menu body under its anchor button, positioned in the viewport (`fixed`) so no scrolling or clipping ancestor (the toolbar scrolls
 * sideways) can cut it off. It is placed before the first paint: below the anchor, moved left when it would run off the right edge,
 * and no taller than the space below.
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
  return (
    <div ref={ref} style={{ position: 'fixed', top: 0, left: 0, visibility: 'hidden' }} className={cn('z-20 overflow-y-auto rounded-md border border-border bg-popover shadow-md', className)}>
      {children}
    </div>
  )
}
