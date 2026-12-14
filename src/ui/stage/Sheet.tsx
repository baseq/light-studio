import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../components/ui/button'
import { cn } from '../lib/utils'
import { MenuBackdrop } from '../MenuBackdrop'
import { useDismiss } from '../useDismiss'

/**
 * A panel over the scene for a list or settings that are opened, used and closed (the object list, the quality settings): rendered at the
 * page level over a `MenuBackdrop` like the app's menus, so a tap outside only closes it, as Escape does. `side` puts it at the left edge
 * below the top bar, `centre` in the middle of the scene.
 */
export function Sheet({ label, place, top, onClose, children }: { label: string; place: 'side' | 'centre'; top: number; onClose(): void; children: ReactNode }) {
  useDismiss(true, onClose)
  // Focus moves into it as it opens, so the keyboard and VoiceOver are where it is, not left on the page (old minor E7).
  const panel = useRef<HTMLElement>(null)
  useEffect(() => panel.current?.focus({ preventScroll: true }), [])
  return (
    <>
      <MenuBackdrop onClose={onClose} />
      {createPortal(
        <section
          ref={panel}
          tabIndex={-1}
          aria-label={label}
          className={cn(
            'fixed z-40 flex flex-col outline-none border border-border bg-card shadow-xl animate-in duration-150',
            place === 'side' ? 'bottom-2 left-2 w-[min(320px,85vw)] rounded-xl slide-in-from-left' : 'left-1/2 w-[min(22rem,92vw)] -translate-x-1/2 rounded-xl fade-in',
          )}
          style={place === 'side' ? { top } : { top, maxHeight: `calc(100dvh - ${top + 8}px)` }}
        >
          <div className="flex min-h-11 shrink-0 items-center justify-between border-b border-border pl-3">
            <h2 className="text-base font-semibold">{label}</h2>
            <Button aria-label={`Close ${label.toLowerCase()}`} variant="ghost" onClick={onClose}>
              <X size={18} />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </section>,
        document.body,
      )}
    </>
  )
}
