import { createPortal } from 'react-dom'

/**
 * A transparent layer over the whole page, under an open menu, rendered at the page level like the menu (see `Popup`: iPad Safari clips
 * fixed elements inside the sideways-scrolling toolbar). A tap outside the menu lands on this layer, so
 * the whole gesture (press, drag, release) is swallowed and nothing underneath reacts; the menu closes when the tap completes (`click`),
 * not on the press, so the layer stays under the finger and the browser's follow-up mouse events cannot reach what was below.
 *
 * It starts no text selection and no long-press callout: the ring opens over it while the finger that held is still down, so the system's
 * own long press lands on it (an iPad showed the whole page selected after a hold).
 */
export function MenuBackdrop({ onClose }: { onClose: () => void }) {
  return createPortal(<div data-testid="menu-backdrop" aria-hidden="true" className="fixed inset-0 z-30 select-none" style={{ touchAction: 'none', WebkitTouchCallout: 'none' }} onClick={onClose} />, document.body)
}
