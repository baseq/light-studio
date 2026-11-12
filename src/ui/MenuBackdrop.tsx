/**
 * A transparent layer over the whole page, under an open menu (whose wrapper sits above it). A tap outside the menu lands on this layer, so
 * the whole gesture (press, drag, release) is swallowed and nothing underneath reacts; the menu closes when the tap completes (`click`),
 * not on the press, so the layer stays under the finger and the browser's follow-up mouse events cannot reach what was below.
 */
export function MenuBackdrop({ onClose }: { onClose: () => void }) {
  return <div data-testid="menu-backdrop" aria-hidden="true" className="fixed inset-0 -z-10" style={{ touchAction: 'none' }} onClick={onClose} />
}
