import { useLayoutEffect, useRef } from 'react'
import { DARK_PILL_EDGE } from './darkPillEdge'
import { useEditorStore } from '../store/editorStore'

/** How far from the pointer the readout's near edge lies (CSS px): close to the finger, not under it. */
const OFFSET_PX = 64
/** The least room between the readout and the window's edges (CSS px). */
const MARGIN_PX = 8
/** Where the readout goes when the drag gave no pointer position: centred, this far above the window's bottom (CSS px). */
const NO_POINTER_BOTTOM_PX = 96

/**
 * The live readout of a drag (`dragReadout`, set by the drag code): the change from the drag's start in a small pill, centred 64 px above
 * the last pointer position the drag was given (below it where there is no room above), kept inside the window. Takes no input.
 */
export function DragReadout() {
  const readout = useEditorStore((s) => s.dragReadout)
  const pill = useRef<HTMLDivElement>(null)
  // Placed from the pill's measured size, before it is painted.
  useLayoutEffect(() => {
    const el = pill.current
    if (!el || !readout) return
    const { width: w, height: h } = el.getBoundingClientRect()
    const W = window.innerWidth
    const H = window.innerHeight
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)))
    const at = readout.at ?? { x: W / 2, y: H - NO_POINTER_BOTTOM_PX + OFFSET_PX }
    const above = at.y - OFFSET_PX - h
    const top = above >= MARGIN_PX ? above : at.y + OFFSET_PX
    el.style.left = `${clamp(at.x - w / 2, MARGIN_PX, W - w - MARGIN_PX)}px`
    el.style.top = `${clamp(top, MARGIN_PX, H - h - MARGIN_PX)}px`
  }, [readout])
  if (!readout) return null
  return (
    <div
      ref={pill}
      role="status"
      data-testid="drag-readout"
      className={`pointer-events-none fixed z-30 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 text-sm font-medium text-white tabular-nums shadow-md ${DARK_PILL_EDGE}`}
    >
      {readout.text}
    </div>
  )
}
