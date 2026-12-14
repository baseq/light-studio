import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Rect } from '../../core/view/viewRects'
import { HOLD_SLOP_PX } from '../../engine/hold'
import { cn } from '../lib/utils'
import { MenuBackdrop } from '../MenuBackdrop'
import { RING_MARGIN_PX, ringLayout, type RingItem } from './ringLayout'

/** An item's size: a round button, comfortably over the 44 px minimum, that fits inside the ring's margin. */
const ITEM_PX = 2 * RING_MARGIN_PX
/** The radius of a ring of up to eight items; more items get a larger ring so neighbours never overlap. */
const BASE_RADIUS_PX = 120
/** The distance between neighbouring item centres a ring keeps at least. */
const ITEM_SPACING_PX = ITEM_PX + 8

/** The radius the ring lays `count` items out at. */
export function ringRadius(count: number): number {
  return Math.max(BASE_RADIUS_PX, (count * ITEM_SPACING_PX) / (2 * Math.PI))
}

type Point = { x: number; y: number }

/**
 * A ring of actions around a point (`at`, page coordinates), moved inwards so it lies wholly inside `area` (see `ringLayout`). Rendered at
 * the page level like `Popup` (a portal into `document.body`, z-40 over a `MenuBackdrop` at z-30): a tap outside lands on the backdrop and
 * closes it, as does Escape (which then goes no further: it does not also deselect). A tap on an item picks it.
 *
 * Slide to pick: while `activePointerId` is down (the finger or button whose hold opened the ring), the item under it is highlighted, and its
 * release over an item picks that item; released anywhere else, or before it left its wobble allowance (`HOLD_SLOP_PX`) around `at`, the
 * ring stays open for a tap. The pointer is followed on the document by
 * position, not by what is under it: a touch stays captured by the element it went down on (the canvas), so the items never see it. A new
 * press of the same pointer id means it had come up already (a right-click whose context menu came after the release): its release is then
 * an ordinary tap.
 */
export function Ring({ label, items, at, area, onPick, onClose, activePointerId }: { label: string; items: RingItem[]; at: Point; area: Rect; onPick(id: string): void; onClose(): void; activePointerId?: number }) {
  const radius = ringRadius(items.length)
  const { centre, positions } = ringLayout(items.length, at, area, radius)
  const reach = radius + RING_MARGIN_PX
  // The ring's top left on the page: the items are placed inside it.
  const origin = { x: centre.x - reach, y: centre.y - reach }
  const [active, setActive] = useState<number | null>(null)
  const reasonId = useId()
  const reasons = [...new Set(items.flatMap((i) => (i.disabled && i.reason ? [i.reason] : [])))]
  const picked = useRef(false)
  const pick = (item: RingItem | undefined) => {
    if (!item || item.disabled || picked.current) return
    picked.current = true
    onPick(item.id)
  }
  // Escape closes the ring and only the ring: the editor's own Escape (deselect, on the window) never sees it.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  // The ring and its backdrop cover the scene: a right-click on them must not bring up the browser's menu either.
  useEffect(() => {
    const prevent = (e: MouseEvent) => e.preventDefault()
    document.addEventListener('contextmenu', prevent, true)
    return () => document.removeEventListener('contextmenu', prevent, true)
  }, [])

  // What the slide listeners read: the latest layout and callbacks, without re-adding the listeners on every render.
  const live = useRef({ items, positions, at, onPick: pick })
  useEffect(() => {
    live.current = { items, positions, at, onPick: pick }
  })
  useEffect(() => {
    if (activePointerId === undefined) return
    let sliding = true
    // Whether the pointer has left its wobble allowance around the point the ring opened at: until then it has not slid anywhere, even when
    // the ring, moved in from an edge, put an item under it.
    let slid = false
    const track = (e: PointerEvent) => {
      const { at: from } = live.current
      if (!slid && Math.hypot(e.clientX - from.x, e.clientY - from.y) > HOLD_SLOP_PX) slid = true
      return slid ? under(e.clientX, e.clientY) : null
    }
    const under = (x: number, y: number): number | null => {
      const { positions: ps, items: its } = live.current
      for (let i = 0; i < ps.length; i++) if (!its[i]?.disabled && Math.hypot(x - ps[i]!.x, y - ps[i]!.y) <= ITEM_PX / 2) return i
      return null
    }
    const onMove = (e: PointerEvent) => {
      if (sliding && e.pointerId === activePointerId) setActive(track(e))
    }
    const onUp = (e: PointerEvent) => {
      if (!sliding || e.pointerId !== activePointerId) return
      sliding = false
      setActive(null)
      const i = track(e)
      if (i !== null) live.current.onPick(live.current.items[i])
    }
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId !== activePointerId) return
      sliding = false
      setActive(null)
    }
    const onDown = (e: PointerEvent) => {
      if (e.pointerId === activePointerId) sliding = false
    }
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onCancel, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onCancel, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [activePointerId])

  return (
    <>
      <MenuBackdrop onClose={onClose} />
      {createPortal(
        // The disc's edge is a ring (a shadow), not a border: a border would shift the absolutely placed items by its width.
        <div
          role="menu"
          aria-label={label}
          className="pointer-events-none fixed z-40 select-none rounded-full bg-popover/85 ring-1 ring-border shadow-lg backdrop-blur-sm"
          style={{ left: origin.x, top: origin.y, width: 2 * reach, height: 2 * reach, touchAction: 'none', WebkitTouchCallout: 'none' }}
        >
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
            <span aria-hidden="true" className="text-sm font-semibold text-muted-foreground">
              {label}
            </span>
            {/* Why an item is not offered ("At most 4 cameras"), in the middle where every item is near; each such item is described by it. */}
            {reasons.map((r, i) => (
              <span key={r} id={`${reasonId}-${i}`} className="max-w-28 text-[11px] leading-tight font-medium text-foreground">
                {r}
              </span>
            ))}
          </div>
          {items.map((item, i) => {
            const p = positions[i]!
            return (
              <button
                key={item.id}
                type="button"
                role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.on}
                // Only a disabled item's reason is shown, so only it is described (old minor E9: no dangling id).
                aria-describedby={item.disabled && item.reason ? `${reasonId}-${reasons.indexOf(item.reason)}` : undefined}
                disabled={item.disabled}
                data-active={active === i ? 'true' : undefined}
                data-on={item.on ? 'true' : undefined}
                onClick={() => pick(item)}
                className={cn(
                  'pointer-events-auto absolute flex items-center justify-center rounded-full border border-border bg-secondary p-0.5 text-center leading-tight font-medium text-secondary-foreground shadow-sm',
                  // A long single word ("Environment") is set a little smaller and tighter so it fits inside the round item.
                  item.label.split(' ').some((w) => w.length > 9) ? 'text-[10px] tracking-tighter' : 'text-[11px]',
                  'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50 data-[on=true]:border-2 data-[on=true]:border-primary data-[on=true]:bg-accent data-[active=true]:bg-primary data-[active=true]:text-primary-foreground',
                )}
                style={{ left: p.x - origin.x - ITEM_PX / 2, top: p.y - origin.y - ITEM_PX / 2, width: ITEM_PX, height: ITEM_PX }}
              >
                {item.label}
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </>
  )
}
