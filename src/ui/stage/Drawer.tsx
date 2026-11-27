import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { Rect } from '../../core/view/viewRects'
import { cn } from '../lib/utils'

/** How far a swipe must carry the drawer toward its edge before letting go tucks it away; a shorter one springs back. */
const TUCK_PX = 64
/** How far a press must move before it counts as a swipe (or, the other way, as a scroll). */
const SWIPE_SLOP_PX = 8

/** Presses on these are the control's own (a slider dragged sideways, text selected): they never swipe the drawer. */
const OWN_GESTURES = 'input, select, textarea, [role="slider"]'

type Swipe = { id: number; x: number; y: number; swiping: boolean }

/**
 * The settings drawer: a column on the right below the top bar (`mode` side), or a bottom sheet (`mode` sheet), at `rect`. It is
 * `role="complementary"` named "Settings", with `title` at its head and `children` scrolling below. It tucks away with its handle (a tab
 * on its inner edge) or a swipe toward its edge: anywhere on a side drawer except on a field or slider (it scrolls up and down as usual),
 * on the head of a bottom sheet (its body scrolls). The drawer follows the finger and springs back when the swipe is short.
 */
export function Drawer({ mode, rect, title, onTuck, children }: { mode: 'side' | 'sheet'; rect: Rect; title: string; onTuck(): void; children: ReactNode }) {
  const [offset, setOffset] = useState(0)
  const swipe = useRef<Swipe | null>(null)
  const side = mode === 'side'
  // The touch moves of a swipe are cancelled (pointer events come first, so a swipe is known by then): otherwise Chromium makes a fling of
  // a swipe let go while moving, and the next tap, which only stops the fling, makes no click (see src/engine/touchMoves.ts).
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const consume = (e: TouchEvent) => {
      if (swipe.current?.swiping && e.cancelable) e.preventDefault()
    }
    el.addEventListener('touchmove', consume, { passive: false })
    return () => el.removeEventListener('touchmove', consume)
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
    const target = e.target as Element
    if (target.closest(OWN_GESTURES)) return
    if (!side && !target.closest('[data-drawer-head]')) return
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, swiping: false }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const s = swipe.current
    if (!s || s.id !== e.pointerId) return
    const along = side ? e.clientX - s.x : e.clientY - s.y
    const across = side ? e.clientY - s.y : e.clientX - s.x
    if (!s.swiping) {
      if (Math.hypot(along, across) < SWIPE_SLOP_PX) return
      // A move mostly across the swipe (a scroll), or away from the edge, is not a swipe: the press is left alone from here.
      if (Math.abs(across) >= Math.abs(along) || along <= 0) {
        swipe.current = null
        return
      }
      s.swiping = true
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    setOffset(Math.max(0, along))
  }
  const onPointerEnd = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const s = swipe.current
    if (!s || s.id !== e.pointerId) return
    swipe.current = null
    const along = side ? e.clientX - s.x : e.clientY - s.y
    setOffset(0)
    if (s.swiping && !cancelled && along >= TUCK_PX) onTuck()
  }

  return (
    <aside
      ref={root}
      role="complementary"
      aria-label="Settings"
      data-mode={mode}
      className={cn(
        'fixed z-20 flex flex-col border-border bg-card shadow-xl animate-in duration-200',
        side ? 'border-l slide-in-from-right' : 'rounded-t-2xl border-t slide-in-from-bottom',
        offset === 0 && 'transition-transform duration-150',
      )}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        transform: offset ? (side ? `translateX(${offset}px)` : `translateY(${offset}px)`) : undefined,
        touchAction: side ? 'pan-y' : undefined,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => onPointerEnd(e, false)}
      onPointerCancel={(e) => onPointerEnd(e, true)}
    >
      <button
        type="button"
        aria-label="Tuck settings away"
        data-drawer-head={side ? undefined : true}
        onClick={onTuck}
        className={cn(
          'flex items-center justify-center border-border bg-card text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          side ? 'absolute top-1/2 -left-11 h-24 w-11 -translate-y-1/2 rounded-l-xl border-y border-l shadow-[-4px_0_8px_-4px_rgb(0_0_0/0.15)]' : 'mx-auto h-11 w-24 shrink-0 touch-none',
        )}
      >
        {side ? <ChevronRight size={22} /> : <ChevronDown size={22} />}
      </button>
      <div data-drawer-head data-testid="drawer-header" className="flex min-h-11 shrink-0 touch-none items-center border-b border-border px-3">
        <h2 className="truncate text-base font-semibold">{title}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </aside>
  )
}

/**
 * The tucked drawer's handle: a tab on the right edge of the scene (a side drawer) or at the bottom (a bottom sheet), named after what it
 * opens: "Settings" for the selection, "Environment" or "Camera settings" with nothing selected.
 */
export function DrawerHandle({ mode, top, label, onOpen }: { mode: 'side' | 'sheet'; top: number; label: string; onOpen(): void }) {
  const side = mode === 'side'
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'fixed z-20 flex items-center justify-center gap-1 border border-border bg-card/95 text-sm font-medium shadow-md backdrop-blur-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        side ? 'right-0 w-11 -translate-y-1/2 flex-col rounded-l-xl border-r-0 py-3' : 'bottom-0 left-1/2 h-11 -translate-x-1/2 rounded-t-xl border-b-0 px-4',
      )}
      style={side ? { top } : undefined}
    >
      {side ? <ChevronLeft size={20} /> : <ChevronUp size={20} />}
      <span className={side ? '[writing-mode:vertical-rl]' : undefined}>{label}</span>
    </button>
  )
}
