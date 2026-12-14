// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Ring, ringRadius } from './Ring'
import { ringLayout, type RingItem } from './ringLayout'

const items: RingItem[] = [
  { id: 'box', label: 'Box' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'plane', label: 'Plane', disabled: true },
]
const at = { x: 500, y: 400 }
const area = { x: 0, y: 0, width: 1200, height: 800 }

function pointer(type: string, id: number, x: number, y: number): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y })
}

/** Dispatches a pointer event on the document, as the browser does for a pointer captured elsewhere (the canvas). */
const send = (e: PointerEvent) => act(() => void document.dispatchEvent(e))

/** Where item `i` sits on the page, as the ring lays it out. */
const itemAt = (i: number) => ringLayout(items.length, at, area, ringRadius(items.length)).positions[i]!

function setup(activePointerId?: number) {
  const onPick = vi.fn()
  const onClose = vi.fn()
  render(<Ring label="Add" items={items} at={at} area={area} onPick={onPick} onClose={onClose} activePointerId={activePointerId} />)
  return { onPick, onClose }
}

it('renders the items as menu items named by their labels, in a menu named by the ring label', () => {
  setup()
  const menu = screen.getByRole('menu', { name: 'Add' })
  expect(within(menu).getAllByRole('menuitem').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Box', 'Sphere', 'Cylinder', 'Plane'])
  for (const label of ['Box', 'Sphere', 'Cylinder', 'Plane']) expect(screen.getByRole('menuitem', { name: label })).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Plane' })).toBeDisabled()
})

it('renders at the page level, above a backdrop (z-40 over z-30)', () => {
  setup()
  const menu = screen.getByRole('menu', { name: 'Add' })
  expect(menu.parentElement).toBe(document.body)
  expect(menu.className).toContain('z-40')
  const backdrop = screen.getByTestId('menu-backdrop')
  expect(backdrop.parentElement).toBe(document.body)
  expect(backdrop.className).toContain('z-30')
})

it('places each item centred on its ring position, at least 44 px across', () => {
  setup()
  const menu = screen.getByRole('menu', { name: 'Add' })
  items.forEach((item, i) => {
    const button = screen.getByRole('menuitem', { name: item.label })
    const p = itemAt(i)
    const size = parseFloat(button.style.width)
    expect(size).toBeGreaterThanOrEqual(44)
    expect(parseFloat(button.style.height)).toBe(size)
    // Items are placed inside the ring's own box, which is placed on the page.
    expect(parseFloat(menu.style.left) + parseFloat(button.style.left) + size / 2).toBeCloseTo(p.x, 6)
    expect(parseFloat(menu.style.top) + parseFloat(button.style.top) + size / 2).toBeCloseTo(p.y, 6)
  })
})

it('picks an item that is tapped', () => {
  const { onPick, onClose } = setup()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sphere' }))
  expect(onPick).toHaveBeenCalledWith('sphere')
  expect(onPick).toHaveBeenCalledTimes(1)
  expect(onClose).not.toHaveBeenCalled()
})

it('picks the item the held pointer comes up over (slide to pick)', () => {
  const { onPick } = setup(5)
  const p = itemAt(2)
  send(pointer('pointermove', 5, p.x - 10, p.y + 5))
  expect(screen.getByRole('menuitem', { name: 'Cylinder' })).toHaveAttribute('data-active', 'true')
  send(pointer('pointerup', 5, p.x - 10, p.y + 5))
  expect(onPick).toHaveBeenCalledWith('cylinder')
  expect(onPick).toHaveBeenCalledTimes(1)
})

it('stays open for a tap when the held pointer comes up away from every item, and ignores other pointers', () => {
  const { onPick, onClose } = setup(5)
  const p = itemAt(0)
  // Another finger lifting over an item picks nothing.
  send(pointer('pointerup', 6, p.x, p.y))
  send(pointer('pointerup', 5, at.x, at.y))
  expect(onPick).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  // Once up, the same pointer id is a new press: its release is a tap, picked by the click.
  send(pointer('pointerup', 5, p.x, p.y))
  expect(onPick).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Box' }))
  expect(onPick).toHaveBeenCalledWith('box')
})

it('does not pick a disabled item the held pointer comes up over', () => {
  const { onPick } = setup(5)
  const p = itemAt(3)
  send(pointer('pointerup', 5, p.x, p.y))
  expect(onPick).not.toHaveBeenCalled()
})

it('stops sliding when the held pointer is cancelled', () => {
  const { onPick } = setup(5)
  const p = itemAt(0)
  send(pointer('pointercancel', 5, p.x, p.y))
  send(pointer('pointerup', 5, p.x, p.y))
  expect(onPick).not.toHaveBeenCalled()
})

it('treats a new press of the pointer id as a tap (the ring opened after that pointer came up)', () => {
  const { onPick } = setup(1)
  const p = itemAt(1)
  send(pointer('pointerdown', 1, p.x, p.y))
  send(pointer('pointerup', 1, p.x, p.y))
  expect(onPick).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sphere' }))
  expect(onPick).toHaveBeenCalledTimes(1)
})

it('closes on Escape, which goes no further (the shortcut that deselects never sees it)', () => {
  const { onClose, onPick } = setup()
  const shortcut = vi.fn()
  window.addEventListener('keydown', shortcut)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  window.removeEventListener('keydown', shortcut)
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onPick).not.toHaveBeenCalled()
  expect(shortcut).not.toHaveBeenCalled()
})

it('closes on a tap outside', () => {
  const { onClose } = setup()
  fireEvent.click(screen.getByTestId('menu-backdrop'))
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('moves itself inside the area near an edge', () => {
  const onPick = vi.fn()
  render(<Ring label="Add" items={items} at={{ x: 10, y: 400 }} area={area} onPick={onPick} onClose={() => {}} />)
  const menu = screen.getByRole('menu', { name: 'Add' })
  // The ring's box is the circle the items lie in: it starts at the area's left edge, not 10 px from it minus its radius.
  expect(parseFloat(menu.style.left)).toBeCloseTo(area.x, 6)
  expect(parseFloat(menu.style.width)).toBeCloseTo(2 * (ringRadius(items.length) + 32), 6)
  for (const item of screen.getAllByRole('menuitem')) expect(parseFloat(menu.style.left) + parseFloat(item.style.left)).toBeGreaterThanOrEqual(area.x)
})

it('keeps the browser menu away while it is open (a right-click on the ring or its backdrop)', () => {
  setup()
  for (const target of [screen.getByTestId('menu-backdrop'), screen.getByRole('menuitem', { name: 'Box' })]) {
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    target.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
  }
})

it('does not pick an item the edge shift put under a finger that never moved; sliding onto it does', () => {
  const onPick = vi.fn()
  const enabled = items.map((i) => ({ ...i, disabled: false }))
  // 10 px from the left edge: the ring moves right, and its 9 o'clock item lands 22 px from the finger.
  const edge = { x: 10, y: 400 }
  render(<Ring label="Add" items={enabled} at={edge} area={area} onPick={onPick} onClose={() => {}} activePointerId={5} />)
  const plane = ringLayout(enabled.length, edge, area, ringRadius(enabled.length)).positions[3]!
  expect(Math.hypot(plane.x - edge.x, plane.y - edge.y)).toBeLessThan(32)
  const sphere = ringLayout(enabled.length, edge, area, ringRadius(enabled.length)).positions[1]!
  send(pointer('pointermove', 5, edge.x + 3, edge.y))
  expect(screen.getByRole('menuitem', { name: 'Box' })).not.toHaveAttribute('data-active')
  send(pointer('pointerup', 5, edge.x + 3, edge.y))
  expect(onPick).not.toHaveBeenCalled()
  cleanup()
  render(<Ring label="Add" items={enabled} at={edge} area={area} onPick={onPick} onClose={() => {}} activePointerId={5} />)
  send(pointer('pointermove', 5, sphere.x, sphere.y))
  send(pointer('pointerup', 5, sphere.x, sphere.y))
  expect(onPick).toHaveBeenCalledWith('sphere')
})

it('shows the reason a disabled item is not offered, visibly, and ties it to the item', () => {
  const withReason: RingItem[] = [{ id: 'cam', label: 'Camera', disabled: true, reason: 'At most 4 cameras' }, { id: 'q', label: 'Quality' }]
  render(<Ring label="Add" items={withReason} at={at} area={area} onPick={() => {}} onClose={() => {}} />)
  const reason = screen.getByText('At most 4 cameras')
  expect(reason).toBeVisible()
  const item = screen.getByRole('menuitem', { name: 'Camera' })
  expect(item).toBeDisabled()
  expect(item).toHaveAccessibleDescription('At most 4 cameras')
})

it('an item that carries a reason but is not disabled points at no description (no dangling aria-describedby: old minor E9)', () => {
  const mixed: RingItem[] = [
    { id: 'a', label: 'Box', disabled: false, reason: 'Not shown' },
    { id: 'b', label: 'Ball', disabled: true, reason: 'At the limit' },
  ]
  render(<Ring label="Add" items={mixed} at={at} area={area} onPick={() => {}} onClose={() => {}} />)
  expect(screen.getByRole('menuitem', { name: 'Box' })).not.toHaveAttribute('aria-describedby')
  expect(screen.getByRole('menuitem', { name: 'Ball' })).toHaveAccessibleDescription('At the limit')
})
